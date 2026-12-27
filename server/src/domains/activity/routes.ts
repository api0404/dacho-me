import { accountOrAddress } from "../../shared/client-address.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { HttpError } from "../../shared/errors.js";
import { inTransaction, postgresPool } from "../../shared/postgres.js";
import { requireAnyModule } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { parseActivityBatch } from "./model.js";
import {
  activityDiagnostics,
  activityHistory,
  activityKey,
  activitySettings,
  issueActivityKey,
  listActivityKeys,
  recordActivityAttempt,
  revokeActivityKey,
  syncActivity,
} from "./store.js";

export const activitySyncPath = "/activity/sync";

async function authorizedKey(raw: unknown, lock = false) {
  const key = await activityKey(raw, lock);
  if (!key)
    throw new HttpError(
      401,
      "Use an active Apple Health sync key in the x-api-key header.",
    );
  if (!(await modulesFor(key.user_id)).boostcamp)
    throw new HttpError(403, "Training access is required for Activity sync.");
  return key;
}

export async function registerActivityRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    if (request.routeOptions.url === activitySyncPath) {
      const key = await authorizedKey(request.headers["x-api-key"]);
      request.principal = { id: key.user_id, name: "Apple Health" };
    } else await requireAnyModule("boostcamp")(request);
  });
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  app.post(
    activitySyncPath,
    {
      bodyLimit: 512 * 1024,
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
    },
    async (request) => {
      const user = request.principal!.id;
      const raw = request.headers["x-api-key"];
      const key = await authorizedKey(raw);
      try {
        return await inTransaction(postgresPool(), async () => {
          await authorizedKey(raw, true);
          const result = await syncActivity(
            user,
            parseActivityBatch(request.body),
          );
          await recordActivityAttempt(user, key.id, result);
          return { ok: true, ...result };
        });
      } catch (error) {
        await recordActivityAttempt(user, key.id, {
          error:
            error instanceof HttpError
              ? error.message
              : "Activity sync could not finish. Retry the same capture.",
        });
        throw error;
      }
    },
  );
  app.get<{ Querystring: { days?: unknown } }>(
    "/activity/history",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    (request) => {
      const days = request.query.days ?? "30";
      if (
        typeof days !== "string" ||
        !/^[1-9][0-9]{0,2}$/.test(days) ||
        Number(days) > 365
      )
        throw new HttpError(400, "Choose a history range from 1 to 365 days.");
      return activityHistory(request.principal!.id, Number(days));
    },
  );
  app.get("/activity/settings", async (request) => {
    const user = request.principal!.id;
    const [settings, keys, diagnostics] = await Promise.all([
      activitySettings(user),
      listActivityKeys(user),
      activityDiagnostics(user),
    ]);
    return { ...settings, keys, diagnostics };
  });
  app.post<{ Body: { name?: unknown } }>(
    "/activity/keys",
    {
      bodyLimit: 4096,
      config: { rateLimit: { max: 8, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const name = request.body?.name ?? "iPhone Shortcut";
      if (typeof name !== "string" || !name.trim() || name.length > 80)
        throw new HttpError(400, "Enter a name for this Activity key.");
      return reply
        .code(201)
        .send(await issueActivityKey(request.principal!.id, name.trim()));
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/activity/keys/:id",
    async (request) => {
      await revokeActivityKey(request.principal!.id, request.params.id);
      return { revoked: true };
    },
  );
}
