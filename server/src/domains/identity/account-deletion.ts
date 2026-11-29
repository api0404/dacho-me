import { ownsHomepage } from "./public-pages.js";
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { changeBoostcampConnection } from "../boostcamp/routes.js";
import { stateDirectory } from "../boostcamp/storage.js";
import { adminEmail, dataDir, tempDir, uploadDir } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { verifyPassword } from "../../shared/security.js";
import { auth, requestHeaders } from "./auth.js";
import { requireAdmin, requireBrowser } from "./authorization.js";

const directories = {
  upload: uploadDir,
  pending: tempDir,
  landmark: path.join(dataDir, "landmark-images"),
  avatar: path.join(dataDir, "avatars"),
  boostcamp: path.join(dataDir, "boostcamp"),
};
type Directory = keyof typeof directories;

db.exec(`CREATE TABLE IF NOT EXISTS account_disk_cleanup (
  directory TEXT NOT NULL CHECK (directory IN ('upload','pending','landmark','avatar','boostcamp')),
  name TEXT NOT NULL,
  PRIMARY KEY (directory, name)
)`);

export const avatarFileName = (user: string) => createHash("sha256").update(user).digest("hex") + ".bin";

type Account = { id: string; email: string; role: string | null };
function accountFor(id: string) {
  return db.prepare<[string], Account>("SELECT id,email,role FROM user WHERE id=?").get(id);
}

export function isProtectedAccount(account: Account): boolean {
  if (ownsHomepage(account.id)) return true;
  if (adminEmail && account.email.toLowerCase() === adminEmail) return true;
  if (account.role !== "admin") return false;
  const firstAdmin = db.prepare<[], { id: string }>(
    "SELECT id FROM user WHERE role='admin' ORDER BY createdAt,id LIMIT 1",
  ).get();
  if (!adminEmail) return firstAdmin?.id === account.id;
  return !db.prepare("SELECT 1 FROM user WHERE role='admin' AND id!=?").get(account.id);
}

const activeWrites = new Map<string, number>();

export async function withAccountWrite<T>(user: string, action: () => T | Promise<T>): Promise<T> {
  // A request can be authenticated before its body is read. Recheck existence
  // before allowing it to write, including when a concurrent delete just finished.
  if (!accountFor(user)) throw new HttpError(401, "Account no longer exists.");
  activeWrites.set(user, (activeWrites.get(user) ?? 0) + 1);
  try { return await action(); }
  finally {
    const remaining = activeWrites.get(user)! - 1;
    if (remaining) activeWrites.set(user, remaining);
    else activeWrites.delete(user);
  }
}

const queue = db.prepare("INSERT OR IGNORE INTO account_disk_cleanup (directory,name) VALUES (?,?)");
const safeName = (name: string) => !!name && name !== "." && name !== ".." && !/[/\\\x00]/.test(name);
const stillReferenced = {
  upload: db.prepare("SELECT 1 FROM files WHERE stored_name=? OR poster_name=?"),
  pending: db.prepare("SELECT 1 FROM pending_uploads WHERE temp_name=?"),
  landmark: db.prepare("SELECT 1 FROM landmark_projects WHERE image_name=? UNION ALL SELECT 1 FROM landmark_project_images WHERE image_name=?"),
};

let cleanupTask: Promise<void> | undefined;

export function cleanupAccountFiles(): Promise<void> {
  cleanupTask ??= (async () => {
    const entries = db.prepare<[], { directory: Directory; name: string }>(
      "SELECT directory,name FROM account_disk_cleanup",
    ).all();
    const done = db.prepare("DELETE FROM account_disk_cleanup WHERE directory=? AND name=?");
    let failed = 0;
    for (const { directory, name } of entries) {
      try {
        if (!safeName(name) || (directory === "boostcamp" && !/^[a-f0-9]{64}$/.test(name))) {
          done.run(directory, name);
          continue;
        }
        const referenced = directory === "upload" ? stillReferenced.upload.get(name, name)
          : directory === "landmark" ? stillReferenced.landmark.get(name, name)
          : directory === "pending" ? stillReferenced.pending.get(name) : false;
        if (!referenced) await rm(path.join(directories[directory], name), { force: true, recursive: directory === "boostcamp" });
        done.run(directory, name);
      } catch {
        failed++;
      }
    }
    if (failed) throw new Error("Account file cleanup will retry " + failed + " item(s).");
  })().finally(() => { cleanupTask = undefined; });
  return cleanupTask;
}

const queueOwnedFiles = db.prepare(`
  INSERT OR IGNORE INTO account_disk_cleanup (directory,name)
  SELECT 'upload',stored_name FROM files WHERE user_id=@user
  UNION ALL SELECT 'upload',poster_name FROM files WHERE user_id=@user AND poster_name IS NOT NULL
  UNION ALL SELECT 'pending',temp_name FROM pending_uploads WHERE user_id=@user
  UNION ALL SELECT 'landmark',image_name FROM landmark_projects WHERE user_id=@user
  UNION ALL SELECT 'landmark',i.image_name FROM landmark_project_images i
    JOIN landmark_projects p ON p.id=i.project_id WHERE p.user_id=@user
`);

const removeOwnedRows = [
  db.prepare("DELETE FROM invites WHERE created_by_user_id=?"),
  db.prepare("DELETE FROM bundles WHERE user_id=?"),
  db.prepare("DELETE FROM short_links WHERE user_id=?"),
  db.prepare("DELETE FROM pending_uploads WHERE user_id=?"),
  db.prepare("DELETE FROM files WHERE user_id=?"),
  db.prepare("DELETE FROM landmark_projects WHERE user_id=?"),
  db.prepare("DELETE FROM verification WHERE value=? AND identifier LIKE 'reset-password:%'"),
];
const passwordFor = db.prepare<[string, string], { password: string | null }>(
  "SELECT password FROM account WHERE userId=? AND accountId=? AND providerId='credential'",
);
const validSession = db.prepare(
  "SELECT 1 FROM session WHERE userId=? AND id=? AND expiresAt>?",
);

const deleteAccount = db.transaction((actorId: string, sessionId: string, targetId: string, email: string | undefined, hash: string) => {
  const actor = accountFor(actorId);
  if (!actor || !validSession.get(actorId, sessionId, Date.now())) throw new HttpError(401, "Sign in to continue.");
  if (actorId !== targetId && actor.role !== "admin") throw new HttpError(403, "Administrator access is required.");
  if (passwordFor.get(actorId, actorId)?.password !== hash)
    throw new HttpError(403, "Your password changed. Re-enter your current password.");

  const target = accountFor(targetId);
  if (!target) throw new HttpError(404, "Account not found.");
  if (isProtectedAccount(target)) throw new HttpError(403, "The site owner or only administrator cannot be deleted.");
  if (email !== undefined && email.trim().toLowerCase() !== target.email.toLowerCase())
    throw new HttpError(400, "Enter the account’s email address to confirm deletion.");
  if (activeWrites.has(targetId))
    throw new HttpError(409, "This account is updating data. Wait for any uploads or other changes to finish, then try again.");

  queueOwnedFiles.run({ user: targetId });
  queue.run("avatar", avatarFileName(targetId));
  const syncSources = db.prepare<[string, string], { source: string }>(`
    SELECT source FROM boostcamp_local_scopes WHERE user_id=?
    UNION SELECT notion_source FROM boostcamp_connections WHERE user_id=? AND notion_source IS NOT NULL
  `).all(targetId, targetId);
  for (const { source } of syncSources) queue.run("boostcamp", path.basename(stateDirectory(targetId, source)));
  for (const statement of removeOwnedRows) statement.run(targetId);
  // SQLite cascades remove sessions, credentials, API keys and linked settings.
  db.prepare("DELETE FROM user WHERE id=?").run(targetId);
});

async function removeAccount(request: FastifyRequest, targetId: string, password: string, email?: string) {
  const current = request.current!;
  const actor = current.user.id;
  const hash = passwordFor.get(actor, actor)?.password;
  if (!hash || !await verifyPassword(password, hash))
    throw new HttpError(403, "Your current password is incorrect.");
  await changeBoostcampConnection(targetId, async () => {
    deleteAccount.immediate(actor, current.session.id, targetId, email, hash);
  });
  void cleanupAccountFiles().catch(console.error);
}

const password = { type: "string", minLength: 1, maxLength: 128 } as const;
export const selfDeletePath = "/account/delete";

export async function registerAccountDeletion(app: FastifyInstance) {
  await app.register(rateLimit, { global: false, keyGenerator: request => request.principal?.id || request.ip });
  const rate = { rateLimit: { max: 5, timeWindow: "1 minute" } };
  app.delete<{ Body: { password: string } }>(
    selfDeletePath, {
      onRequest: requireBrowser, config: rate,
      schema: { body: { type: "object", required: ["password"], additionalProperties: false, properties: { password } } },
    }, async (request, reply) => {
      await removeAccount(request, request.principal!.id, request.body.password);
      try {
        const logout = await auth.api.signOut({ headers: requestHeaders(request), asResponse: true });
        const cookies = logout.headers.getSetCookie();
        if (cookies.length) reply.header("Set-Cookie", cookies);
      } catch {
        request.log.warn("Account deleted. Could not clear the browser session cookie.");
      }
      return { deleted: true };
    },
  );
  app.delete<{ Params: { id: string }; Body: { email: string; password: string } }>(
    "/admin/users/:id", {
      onRequest: requireAdmin, config: rate,
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string", minLength: 1, maxLength: 128 } } },
        body: {
          type: "object", required: ["email", "password"], additionalProperties: false,
          properties: { email: { type: "string", minLength: 3, maxLength: 320 }, password },
        },
      },
    }, async request => {
      if (request.params.id === request.principal!.id)
        throw new HttpError(400, "Use Account settings to delete your own account.");
      await removeAccount(request, request.params.id, request.body.password, request.body.email);
      return { deleted: true };
    },
  );
}

