import { appOrigin } from "../../shared/origins.js";
import { postgresConnection } from "../../shared/postgres.js";
import { mutationBodySchema } from "../../shared/validation.js";
import { authForApp } from "./auth.js";

import type { FastifyInstance } from "fastify";
import { id, inviteToken, now, tokenHash } from "../../shared/security.js";
import type { ApiRoute } from "../../shared/types.js";

import { requireAdmin, requireBrowser } from "./authorization.js";
import { registerAccountRoutes } from "./account-routes.js";
import { registerAccountDeletion } from "./account-deletion.js";
import { registerDataExport } from "./account-export.js";
import { registerSupportRoutes } from "./support-routes.js";
import { registerAdminUserRoutes } from "./admin-user-routes.js";
import { isModule, modulesFor, noModules, parseModules } from "./modules.js";
import { registerPublicPageEditor } from "./public-pages.js";
import { registerPublicProfileRoutes } from "./public-profile-routes.js";
export async function registerIdentityRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request) => {
    const path = request.routeOptions.url;
    if (path?.startsWith("/admin/")) await requireAdmin(request);
    else if (path?.startsWith("/api-keys")) await requireBrowser(request);
  });
  app.get<ApiRoute>(
    "/page-session",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const module = request.query.module;
      response
        .code(
          !request.current
            ? 401
            : module === "admin"
              ? request.current.user.role === "admin"
                ? 204
                : 403
              : isModule(module)
                ? (await modulesFor(request.current.user.id))[module]
                  ? 204
                  : 403
                : 204,
        )
        .headers({ "Cache-Control": "no-store" });
      response.send();
      return;
    },
  );
  app.get<ApiRoute>(
    "/admin/invites",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const adminSession = request.current!;
      if (adminSession)
        response.code(200).send({
          invites: (
            await postgresConnection().query(`
            SELECT id,(extract(epoch from created_at)*1000)::float8 AS created_at,
              (extract(epoch from expires_at)*1000)::float8 AS expires_at,max_uses,use_count,
              (extract(epoch from revoked_at)*1000)::float8 AS revoked_at,files,atlas,boostcamp,nutrition,weight,places,digital_activity,journal
            FROM identity.invites ORDER BY created_at DESC
          `)
          ).rows,
        });
      return;
    },
  );
  app.post<ApiRoute>(
    "/admin/invites",
    { bodyLimit: 16 * 1024, schema: { body: mutationBodySchema } },
    async (request, response) => {
      const adminSession = request.current!;
      if (!adminSession) return;
      const body = request.body;
      const modules =
        body.modules === undefined
          ? { ...noModules, files: true, atlas: true }
          : parseModules(body.modules, noModules);
      if (!modules) {
        response.code(400).send({ error: "Select valid module permissions." });
        return;
      }
      const maxUses = Number(body.maxUses || 1);
      const expiresIn = Number(body.expiresIn || 604800);
      if (
        !Number.isSafeInteger(maxUses) ||
        maxUses < 1 ||
        maxUses > 100 ||
        !Number.isSafeInteger(expiresIn) ||
        expiresIn < 300 ||
        expiresIn > 2592000
      ) {
        response.code(400).send({ error: "Invalid invite limits." });
        return;
      }
      const token = inviteToken();
      const inviteId = id();
      const createdAt = now();
      const expiresAt = createdAt + expiresIn * 1000;
      await postgresConnection().query(
        `
        INSERT INTO identity.invites (id,token_hash,created_by_user_id,created_at,expires_at,max_uses,files,atlas,boostcamp,nutrition,weight,places,digital_activity,journal)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      `,
        [
          inviteId,
          tokenHash(token),
          adminSession.user.id,
          new Date(createdAt),
          new Date(expiresAt),
          maxUses,
          modules.files,
          modules.atlas,
          modules.boostcamp,
          modules.nutrition,
          modules.weight,
          modules.places,
          modules.digital_activity,
          modules.journal,
        ],
      );
      response.code(201).send({
        invite: {
          id: inviteId,
          url: `${appOrigin}/sign-up?invite=${encodeURIComponent(token)}`,
          created_at: createdAt,
          expires_at: expiresAt,
          max_uses: maxUses,
          use_count: 0,
          files: modules.files,
          atlas: modules.atlas,
          boostcamp: modules.boostcamp,
          nutrition: modules.nutrition,
          weight: modules.weight,
          places: modules.places,
          digital_activity: modules.digital_activity,
          journal: modules.journal,
        },
      });
      return;
    },
  );
  app.delete<ApiRoute>(
    "/admin/invites/:id",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const adminSession = request.current!;
      if (!adminSession) return;
      const result = await postgresConnection().query(
        "UPDATE identity.invites SET revoked_at=CURRENT_TIMESTAMP WHERE id=$1 AND revoked_at IS NULL",
        [request.params.id],
      );
      response
        .code(result.rowCount ? 200 : 404)
        .send(
          result.rowCount ? { revoked: true } : { error: "Invite not found." },
        );
      return;
    },
  );
  app.get<ApiRoute>(
    "/api-keys",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const user = request.principal!;

      const { rows: keys } = await postgresConnection().query<{
        id: string;
        name: string;
        createdAt: Date;
        lastRequest: Date | null;
        enabled: boolean;
      }>(
        'SELECT id,name,"createdAt","lastRequest",enabled FROM identity.apikey WHERE "referenceId"=$1 ORDER BY "createdAt" DESC',
        [user.id],
      );
      response.code(200).send({
        apiKeys: keys.map((key) => ({
          id: key.id,
          name: key.name,
          createdAt: key.createdAt.getTime(),
          lastUsedAt: key.lastRequest?.getTime() ?? null,
          revokedAt: key.enabled ? null : key.createdAt.getTime(),
        })),
      });
      return;
    },
  );
  app.post<ApiRoute>(
    "/api-keys",
    { bodyLimit: 16 * 1024, schema: { body: mutationBodySchema } },
    async (request, response) => {
      const user = request.principal!;
      if (!(await modulesFor(user.id)).files) {
        response
          .code(403)
          .send({ error: "Files access is not enabled for this account." });
        return;
      }

      const body = request.body;
      const name =
        String(body.name || "ShareX key")
          .trim()
          .slice(0, 80) || "ShareX key";
      const created = await authForApp().api.createApiKey({
        body: { name, userId: user.id, permissions: { files: ["upload"] } },
      });
      response.code(201).send({ id: created.id, token: created.key, name });
      return;
    },
  );
  app.delete<ApiRoute>(
    "/api-keys/:id",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const user = request.principal!;

      const result = await postgresConnection().query(
        'UPDATE identity.apikey SET enabled=false,"updatedAt"=CURRENT_TIMESTAMP WHERE id=$1 AND "referenceId"=$2',
        [request.params.id, user.id],
      );
      response
        .code(result.rowCount ? 200 : 404)
        .send(
          result.rowCount ? { revoked: true } : { error: "API key not found." },
        );
      return;
    },
  );
  await app.register(registerAccountRoutes);
  await app.register(registerPublicPageEditor);
  await app.register(registerAccountDeletion);
  await app.register(registerDataExport);
  await app.register(registerSupportRoutes);
  await app.register(registerAdminUserRoutes);
  await app.register(registerPublicProfileRoutes);
}
