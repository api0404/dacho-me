import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { dataDir } from "../../shared/config.js";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { requireAdmin } from "./authorization.js";
import { avatarFileName, isProtectedAccount } from "./account-deletion.js";
import { avatarMime } from "./public-pages.js";
import {
  moduleNames,
  modulesFor,
  setModules,
  type ModuleGrants,
} from "./modules.js";

const params = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", minLength: 1, maxLength: 128 } },
} as const;
const moduleBody = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: Object.fromEntries(
    moduleNames.map((module) => [module, { type: "boolean" }]),
  ),
} as const;

export async function registerAdminUserRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireAdmin);

  app.get("/admin/users", async (request) => {
    const { rows: users } = await postgresConnection().query<{
      id: string;
      name: string;
      email: string;
      emailVerified: boolean;
      image: string | null;
      role: string | null;
      createdAt: Date;
      sessionCount: number;
    }>(`SELECT u.id,u.name,u.email,u."emailVerified",u.role,u."createdAt",u.image,
        (SELECT COUNT(*)::integer FROM identity.session s WHERE s."userId"=u.id AND s."expiresAt">CURRENT_TIMESTAMP) AS "sessionCount"
      FROM identity."user" u ORDER BY u."createdAt" DESC`);
    return {
      users: await Promise.all(
        users.map(async (user) => ({
          ...user,
          image: avatarMime(user.image)
            ? `/api/admin/users/${encodeURIComponent(user.id)}/avatar`
            : null,
          createdAt: user.createdAt.getTime(),
          modules: await modulesFor(user.id),
          canDelete:
            user.id !== request.principal!.id &&
            !(await isProtectedAccount(user)),
        })),
      ),
    };
  });

  app.get<{ Params: { id: string } }>(
    "/admin/users/:id/avatar",
    { schema: { params } },
    async (request, reply) => {
      const { id } = request.params;
      const {
        rows: [user],
      } = await postgresConnection().query<{ image: string | null }>(
        'SELECT image FROM identity."user" WHERE id=$1',
        [id],
      );
      const mime = avatarMime(user?.image ?? null);
      if (!mime) throw new HttpError(404, "Profile image not found.");
      let bytes: Buffer;
      try {
        bytes = await readFile(
          path.join(dataDir, "avatars", avatarFileName(id)),
        );
      } catch {
        throw new HttpError(404, "Profile image not found.");
      }
      return reply
        .header("Content-Type", mime)
        .header("Cache-Control", "private, no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(bytes);
    },
  );

  app.patch<{ Params: { id: string }; Body: Partial<ModuleGrants> }>(
    "/admin/users/:id/modules",
    { schema: { params, body: moduleBody } },
    async (request) => {
      const {
        rows: [user],
      } = await postgresConnection().query<{ role: string | null }>(
        'SELECT role FROM identity."user" WHERE id=$1',
        [request.params.id],
      );
      if (!user) throw new HttpError(404, "User not found.");
      if (user.role === "admin")
        throw new HttpError(400, "Administrator modules cannot be restricted.");
      await setModules(request.params.id, request.body);
      return { modules: await modulesFor(request.params.id) };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/admin/users/:id/sessions",
    { schema: { params } },
    async (request) => {
      const db = postgresConnection();
      const user = await db.query('SELECT 1 FROM identity."user" WHERE id=$1', [
        request.params.id,
      ]);
      if (!user.rowCount) throw new HttpError(404, "User not found.");
      const result = await db.query(
        'DELETE FROM identity.session WHERE "userId"=$1',
        [request.params.id],
      );
      return { revoked: result.rowCount };
    },
  );
}
