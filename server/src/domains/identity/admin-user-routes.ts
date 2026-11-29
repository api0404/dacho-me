import type { FastifyInstance } from "fastify";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { requireAdmin } from "./authorization.js";
import { isProtectedAccount } from "./account-deletion.js";
import { moduleNames, modulesFor, setModules, type ModuleGrants } from "./modules.js";

const params = { type: "object", required: ["id"], properties: { id: { type: "string", minLength: 1, maxLength: 128 } } } as const;
const moduleBody = {
  type: "object", minProperties: 1, additionalProperties: false,
  properties: Object.fromEntries(moduleNames.map(module => [module, { type: "boolean" }])),
} as const;

export async function registerAdminUserRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireAdmin);

  app.get("/admin/users", async request => {
    const users = db.prepare<unknown[], {
      id: string; name: string; email: string; emailVerified: number;
      role: string | null; createdAt: number; sessionCount: number;
    }>(`SELECT u.id,u.name,u.email,u.emailVerified,u.role,u.createdAt,
        (SELECT COUNT(*) FROM session s WHERE s.userId=u.id AND s.expiresAt>?) AS sessionCount
      FROM user u ORDER BY u.createdAt DESC`).all(Date.now());
    return { users: users.map((user) => ({ ...user,
      emailVerified: Boolean(user.emailVerified), modules: modulesFor(user.id),
      canDelete: user.id !== request.principal!.id && !isProtectedAccount(user),
    })) };
  });

  app.patch<{ Params: { id: string }; Body: Partial<ModuleGrants> }>(
    "/admin/users/:id/modules", { schema: { params, body: moduleBody } },
    async (request) => {
      const user = db.prepare<unknown[], { role: string | null }>("SELECT role FROM user WHERE id=?")
        .get(request.params.id);
      if (!user) throw new HttpError(404, "User not found.");
      if (user.role === "admin") throw new HttpError(400, "Administrator modules cannot be restricted.");
      setModules(request.params.id, request.body);
      return { modules: modulesFor(request.params.id) };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/admin/users/:id/sessions", { schema: { params } },
    async (request) => {
      const user = db.prepare("SELECT 1 FROM user WHERE id=?").get(request.params.id);
      if (!user) throw new HttpError(404, "User not found.");
      const result = db.prepare("DELETE FROM session WHERE userId=?").run(request.params.id);
      return { revoked: result.changes };
    },
  );
}
