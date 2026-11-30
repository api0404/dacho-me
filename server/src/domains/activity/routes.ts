import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { NotionError, uuid } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import { calendarDate, instant, parseActivityBatch } from "./model.js";
import { activityHistory, reconcileActivity, syncActivity, validateActivitySource } from "./notion.js";
import {
  activityDiagnostics, activityKey, activitySettings, issueActivityKey, listActivityKeys,
  pendingActivityWrites, reconciliationDelay, recordActivityAttempt, revokeActivityKey, saveActivitySource, withActivityWrite,
} from "./store.js";

export const activitySyncPath = "/activity/sync";

function settingsResponse(user: string) {
  const config = activitySettings(user);
  return {
    ...config, connected: !!notionFor(user), keys: listActivityKeys(user), diagnostics: activityDiagnostics(user),
    pending: config.source ? pendingActivityWrites(user, config.source).map(write => ({
      day: write.day, retryAvailableAt: instant(write.started_at + reconciliationDelay),
    })) : [],
  };
}

function authorizedKey(raw: unknown) {
  const key = activityKey(raw);
  if (!key) throw new HttpError(401, "Use an active Apple Health sync key in the x-api-key header.");
  if (!modulesFor(key.user_id).boostcamp) throw new HttpError(403, "Training access is required for Activity sync.");
  return key;
}

export async function registerActivityRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    if (request.routeOptions.url === activitySyncPath) {
      const key = authorizedKey(request.headers["x-api-key"]);
      request.principal = { id: key.user_id, name: "Apple Health" };
    } else await requireAnyModule("boostcamp")(request);
  });
  await app.register(rateLimit, { global: false, keyGenerator: request => request.principal?.id || request.ip });

  app.post(activitySyncPath, { bodyLimit: 512 * 1024, config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async request => {
      const user = request.principal!.id;
      return withActivityWrite(user, async renew => {
        const key = authorizedKey(request.headers["x-api-key"]);
        try {
          const result = await syncActivity(user, parseActivityBatch(request.body), renew);
          recordActivityAttempt(user, key.id, result);
          return { ok: true, ...result };
        } catch (cause) {
          const error = cause instanceof NotionError && cause.upstreamStatus === 400
            ? new HttpError(422, "Notion rejected the Daily Activity row. Check the Activity schema and reconnect the table.")
            : cause;
          recordActivityAttempt(user, key.id, {
            error: error instanceof HttpError ? error.message : "Activity sync could not finish. Retry the same capture.",
          });
          throw error;
        }
      });
    });

  app.get<{ Querystring: { days?: unknown } }>("/activity/history", {
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
  }, async request => {
    const days = request.query.days ?? "30";
    if (typeof days !== "string" || !/^[1-9][0-9]{0,2}$/.test(days) || Number(days) > 365)
      throw new HttpError(400, "Choose a history range from 1 to 365 days.");
    return activityHistory(request.principal!.id, Number(days));
  });

  app.get("/activity/settings", async request => settingsResponse(request.principal!.id));
  app.put<{ Body: { source?: unknown } }>("/activity/settings", {
    bodyLimit: 4096, config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
  }, async request => {
    const user = request.principal!.id;
    const source = request.body?.source === null ? null : uuid(request.body?.source);
    return withActivityWrite(user, async renew => {
      if (source) {
        const notion = notionFor(user);
        if (!notion) throw new HttpError(409, "Connect Notion in Account first.");
        await validateActivitySource(notion, source);
      }
      renew();
      saveActivitySource(user, source);
      return settingsResponse(user);
    });
  });

  app.post<{ Body: { name?: unknown } }>("/activity/keys", {
    bodyLimit: 4096, config: { rateLimit: { max: 8, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const user = request.principal!.id;
    const name = request.body?.name ?? "iPhone Shortcut";
    if (typeof name !== "string" || !name.trim() || name.length > 80)
      throw new HttpError(400, "Enter a name for this Activity key.");
    if (!activitySettings(user).source || !notionFor(user))
      throw new HttpError(409, "Connect Daily Activity in Notion before creating a key.");
    return reply.code(201).send(issueActivityKey(user, name.trim()));
  });

  app.delete<{ Params: { id: string } }>("/activity/keys/:id", async request => {
    revokeActivityKey(request.principal!.id, request.params.id);
    return { revoked: true };
  });

  app.post<{ Body: { day?: unknown; allowRetry?: unknown } }>("/activity/reconcile", {
    bodyLimit: 4096, config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async request => {
    const user = request.principal!.id;
    const day = request.body?.day;
    if (typeof day !== "string" || !Number.isFinite(calendarDate(day)))
      throw new HttpError(400, "Choose the date of an unconfirmed Activity write.");
    return withActivityWrite(user, renew => reconcileActivity(user, day, request.body?.allowRetry === true, renew));
  });
}
