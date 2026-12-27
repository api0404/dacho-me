import { accountOrAddress } from "../../shared/client-address.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import rateLimit from "@fastify/rate-limit";
import { validDay } from "../../shared/calendar.js";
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
import { sleepSignalKinds } from "./sleep-model.js";
import {
  recordSleepSignal,
  saveSleepNight,
  sleepHistoryNights,
  sleepOverview,
} from "./sleep-store.js";

export const activitySyncPath = "/activity/sync";
export const sleepSignalPath = "/activity/sleep/signals";
const keyPaths = [activitySyncPath, sleepSignalPath];

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const sleepSignal = z.object({
  event: z.string().trim().toLowerCase().pipe(z.enum(sleepSignalKinds)),
});
const sleepNight = z.strictObject({
  bedtime: time,
  wake: time,
  quality: z.number().int().min(1).max(5).nullable(),
});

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
    if (keyPaths.includes(request.routeOptions.url ?? "")) {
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
  app.post(
    sleepSignalPath,
    {
      bodyLimit: 1024,
      // Switching between apps sends several signals in a row.
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
    },
    async (request) => {
      const parsed = sleepSignal.safeParse(request.body);
      if (!parsed.success)
        throw new HttpError(400, "Set event to closed, opened or alarm.");
      const key = await authorizedKey(request.headers["x-api-key"]);
      return {
        ok: true,
        ...(await recordSleepSignal(key.user_id, key.id, parsed.data.event)),
      };
    },
  );
  app.get<{ Querystring: { days?: unknown } }>("/activity/sleep", (request) => {
    const days = request.query.days ?? "14";
    if (
      typeof days !== "string" ||
      !/^[1-9][0-9]?$/.test(days) ||
      Number(days) > sleepHistoryNights
    )
      throw new HttpError(400, "Choose a range from 1 to 90 nights.");
    return sleepOverview(request.principal!.id, Date.now(), Number(days));
  });
  app.put<{ Params: { day: string } }>(
    "/activity/sleep/nights/:day",
    { bodyLimit: 1024 },
    async (request) => {
      const parsed = sleepNight.safeParse(request.body);
      if (!parsed.success)
        throw new HttpError(
          400,
          "Enter a bedtime, a wake-up time and an optional quality from 1 to 5.",
        );
      return saveSleepNight(
        request.principal!.id,
        validDay(request.params.day),
        parsed.data,
      );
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
