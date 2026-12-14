import { ownsHomepage } from "./public-pages.js";
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import {
  adminEmail,
  dataDir,
  tempDir,
  uploadDir,
} from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { verifyPassword } from "../../shared/security.js";
import { authForApp, requestHeaders } from "./auth.js";
import { requireAdmin, requireBrowser } from "./authorization.js";

const directories = {
  upload: uploadDir,
  pending: tempDir,
  landmark: path.join(dataDir, "landmark-images"),
  avatar: path.join(dataDir, "avatars"),
  boostcamp: path.join(dataDir, "boostcamp"),
};
type Directory = keyof typeof directories;

export const avatarFileName = (user: string) =>
  createHash("sha256").update(user).digest("hex") + ".bin";

type Account = { id: string; email: string; role: string | null };
async function accountFor(id: string) {
  return (
    await postgresConnection().query<Account>(
      'SELECT id,email,role FROM identity."user" WHERE id=$1',
      [id],
    )
  ).rows[0];
}

export async function isProtectedAccount(account: Account): Promise<boolean> {
  if (await ownsHomepage(account.id)) return true;
  if (adminEmail && account.email.toLowerCase() === adminEmail) return true;
  if (account.role !== "admin") return false;
  const db = postgresConnection();
  if (!adminEmail) {
    const {
      rows: [first],
    } = await db.query<{ id: string }>(
      `SELECT id FROM identity."user" WHERE role='admin' ORDER BY "createdAt",id LIMIT 1`,
    );
    return first?.id === account.id;
  }
  return !(
    await db.query(
      `SELECT 1 FROM identity."user" WHERE role='admin' AND id<>$1 LIMIT 1`,
      [account.id],
    )
  ).rowCount;
}

const activeWrites = new Map<string, number>();
const deleting = new Set<string>();

export async function withAccountWrite<T>(
  user: string,
  action: () => T | Promise<T>,
): Promise<T> {
  if (deleting.has(user))
    throw new HttpError(409, "Account deletion is in progress.");
  activeWrites.set(user, (activeWrites.get(user) ?? 0) + 1);
  try {
    if (!(await accountFor(user)))
      throw new HttpError(401, "Account no longer exists.");
    return await action();
  } finally {
    const remaining = activeWrites.get(user)! - 1;
    if (remaining) activeWrites.set(user, remaining);
    else activeWrites.delete(user);
  }
}

const safeName = (name: string) =>
  !!name &&
  name !== "." &&
  name !== ".." &&
  !name.includes("/") &&
  !name.includes(String.fromCharCode(92)) &&
  !name.includes(String.fromCharCode(0));
const references: Partial<Record<Directory, string>> = {
  upload: "SELECT 1 FROM library.files WHERE stored_name=$1 OR poster_name=$1",
  pending: "SELECT 1 FROM library.pending_uploads WHERE temp_name=$1",
  landmark:
    "SELECT 1 FROM library.archived_projects WHERE image_name=$1 UNION ALL SELECT 1 FROM library.archived_project_images WHERE image_name=$1",
};
let cleanupTask: Promise<void> | undefined;

export function cleanupAccountFiles(): Promise<void> {
  cleanupTask ??= (async () => {
    const db = postgresConnection();
    const { rows } = await db.query<{ directory: Directory; name: string }>(
      "SELECT directory,name FROM core.account_disk_cleanup",
    );
    let failed = 0;
    for (const { directory, name } of rows) {
      try {
        const lookup = references[directory];
        const referenced = lookup && (await db.query(lookup, [name])).rowCount;
        const valid =
          safeName(name) &&
          (directory !== "boostcamp" || /^[a-f0-9]{64}$/.test(name));
        if (valid && !referenced)
          await rm(path.join(directories[directory], name), {
            force: true,
            recursive: directory === "boostcamp",
          });
        await db.query(
          "DELETE FROM core.account_disk_cleanup WHERE directory=$1 AND name=$2",
          [directory, name],
        );
      } catch {
        failed++;
      }
    }
    if (failed)
      throw new Error(
        "Account file cleanup will retry " + failed + " item(s).",
      );
  })().finally(() => {
    cleanupTask = undefined;
  });
  return cleanupTask;
}

async function passwordFor(user: string) {
  const {
    rows: [credential],
  } = await postgresConnection().query<{ password: string | null }>(
    `SELECT password FROM identity.account WHERE "userId"=$1 AND "accountId"=$1 AND "providerId"='credential'`,
    [user],
  );
  return credential?.password;
}

async function removeAccount(
  request: FastifyRequest,
  targetId: string,
  password: string,
  email?: string,
) {
  const current = request.current!;
  const actorId = current.user.id;
  const hash = await passwordFor(actorId);
  if (!hash || !(await verifyPassword(password, hash)))
    throw new HttpError(403, "Your current password is incorrect.");
  if (deleting.has(targetId) || activeWrites.has(targetId))
    throw new HttpError(
      409,
      "This account is updating data. Wait for any uploads or other changes to finish, then try again.",
    );

  deleting.add(targetId);
  try {
    await inTransaction(postgresPool(), async (db) => {
      await db.query(
        'SELECT id FROM identity."user" WHERE id IN ($1,$2) ORDER BY id FOR UPDATE',
        [actorId, targetId],
      );
      const actor = await accountFor(actorId);
      const session = await db.query(
        'SELECT 1 FROM identity.session WHERE "userId"=$1 AND id=$2 AND "expiresAt">CURRENT_TIMESTAMP',
        [actorId, current.session.id],
      );
      if (!actor || !session.rowCount)
        throw new HttpError(401, "Sign in to continue.");
      if (actorId !== targetId && actor.role !== "admin")
        throw new HttpError(403, "Administrator access is required.");
      if ((await passwordFor(actorId)) !== hash)
        throw new HttpError(
          403,
          "Your password changed. Re-enter your current password.",
        );
      const target = await accountFor(targetId);
      if (!target) throw new HttpError(404, "Account not found.");
      if (await isProtectedAccount(target))
        throw new HttpError(
          403,
          "The site owner or only administrator cannot be deleted.",
        );
      if (
        email !== undefined &&
        email.trim().toLowerCase() !== target.email.toLowerCase()
      )
        throw new HttpError(
          400,
          "Enter the account’s email address to confirm deletion.",
        );
      const {
        rows: [sync],
      } = await db.query<{ running: boolean }>(
        "SELECT lease_until>CURRENT_TIMESTAMP AS running FROM training.sync_connections WHERE user_id=$1 FOR UPDATE",
        [targetId],
      );
      if (sync?.running)
        throw new HttpError(
          409,
          "Wait for workout sync to finish before deleting this account.",
        );

      const { rows: providerRuns } = await db.query<{running:boolean}>(
        "SELECT coalesce(lease_until>CURRENT_TIMESTAMP,false) AS running FROM integrations.connections WHERE user_id=$1 FOR UPDATE", [targetId],
      );
      if (providerRuns.some(row=>row.running)) throw new HttpError(409,"Wait for provider sync to finish before deleting this account.");

      await db.query(
        `
        INSERT INTO core.account_disk_cleanup (directory,name)
        SELECT 'upload',stored_name FROM library.files WHERE user_id=$1
        UNION ALL SELECT 'upload',poster_name FROM library.files WHERE user_id=$1 AND poster_name IS NOT NULL
        UNION ALL SELECT 'pending',temp_name FROM library.pending_uploads WHERE user_id=$1
        UNION ALL SELECT 'landmark',image_name FROM library.archived_projects WHERE user_id=$1
        UNION ALL SELECT 'landmark',i.image_name FROM library.archived_project_images i
          JOIN library.archived_projects p ON p.id=i.project_id WHERE p.user_id=$1
        UNION ALL SELECT 'avatar',$2::text ON CONFLICT DO NOTHING
      `,
        [targetId, avatarFileName(targetId)],
      );
      await db.query(
        "DELETE FROM identity.invites WHERE created_by_user_id=$1",
        [targetId],
      );
      await db.query("DELETE FROM library.collections WHERE user_id=$1", [
        targetId,
      ]);
      await db.query("DELETE FROM library.short_links WHERE user_id=$1", [
        targetId,
      ]);
      await db.query("DELETE FROM library.pending_uploads WHERE user_id=$1", [
        targetId,
      ]);
      await db.query("DELETE FROM library.files WHERE user_id=$1", [targetId]);
      await db.query("DELETE FROM library.archived_projects WHERE user_id=$1", [
        targetId,
      ]);
      await db.query(
        "DELETE FROM identity.verification WHERE value=$1 AND identifier LIKE 'reset-password:%'",
        [targetId],
      );
      await db.query('DELETE FROM identity."user" WHERE id=$1', [targetId]);
    });
  } finally {
    deleting.delete(targetId);
  }
  void cleanupAccountFiles().catch(console.error);
}

const password = { type: "string", minLength: 1, maxLength: 128 } as const;
export const selfDeletePath = "/account/delete";

export async function registerAccountDeletion(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (request) => request.principal?.id || request.ip,
  });
  const rate = { rateLimit: { max: 5, timeWindow: "1 minute" } };
  app.delete<{ Body: { password: string } }>(
    selfDeletePath,
    {
      onRequest: requireBrowser,
      config: rate,
      schema: {
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password },
        },
      },
    },
    async (request, reply) => {
      await removeAccount(
        request,
        request.principal!.id,
        request.body.password,
      );
      try {
        const logout = await authForApp().api.signOut({
          headers: requestHeaders(request),
          asResponse: true,
        });
        const cookies = logout.headers.getSetCookie();
        if (cookies.length) reply.header("Set-Cookie", cookies);
      } catch {
        request.log.warn(
          "Account deleted. Could not clear the browser session cookie.",
        );
      }
      return { deleted: true };
    },
  );
  app.delete<{
    Params: { id: string };
    Body: { email: string; password: string };
  }>(
    "/admin/users/:id",
    {
      onRequest: requireAdmin,
      config: rate,
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", minLength: 1, maxLength: 128 } },
        },
        body: {
          type: "object",
          required: ["email", "password"],
          additionalProperties: false,
          properties: {
            email: { type: "string", minLength: 3, maxLength: 320 },
            password,
          },
        },
      },
    },
    async (request) => {
      if (request.params.id === request.principal!.id)
        throw new HttpError(
          400,
          "Use Account settings to delete your own account.",
        );
      await removeAccount(
        request,
        request.params.id,
        request.body.password,
        request.body.email,
      );
      return { deleted: true };
    },
  );
}
