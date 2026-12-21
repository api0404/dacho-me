import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { registerHeadcountRoutes } from "./headcounts.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { requireAdmin, requireAnyModule } from "../identity/authorization.js";
import { assertConnectionIdle } from "../../integrations/runtime/lifecycle.js";
import {
  credentialInput,
  studioConfig as config,
  adminOverview,
  publicDirectory,
  saveCredentials,
  reauthenticate,
} from "../../integrations/jobs/mysports.js";
export { startOccupancyScheduler } from "../../integrations/jobs/mysports.js";
import {
  modelForecastSnapshots,
  occupancyHistory,
  occupancyDisplay,
  saveOccupancyDisplay,
  occupancyRange,
  occupancyRawExport,
  overview,
  saveBedtime,
  studios,
} from "./storage.js";

const bedtimeInput = z.object({
  bedtime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
});
const historyInput = z.object({
  studioId: z.coerce.number().int().positive(),
  date: z.string().date(),
  lead: z.enum(["55", "175"]).default("55").transform(Number),
});

const historyExportInput = historyInput.omit({ date: true }).extend({
  from: historyInput.shape.date,
  to: historyInput.shape.date,
});

export async function registerOccupancyRoutes(app: FastifyInstance) {
  const training = { onRequest: requireAnyModule("boostcamp") };
  const admin = { onRequest: requireAdmin };
  registerHeadcountRoutes(app);
  app.get("/training/occupancy/display", training, async (request, reply) => {
    return reply
      .header("Cache-Control", "private, no-store")
      .send(await occupancyDisplay(request.principal!.id));
  });
  app.put("/training/occupancy/display", training, async (request, reply) => {
    const parsed = z
      .object({
        unit: z.enum(["people", "percent"]),
        capacity: z.number().int().min(1).max(10000),
      })
      .safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(
        400,
        "Choose an occupancy unit and a capacity of 1–10000 people.",
      );
    return reply
      .header("Cache-Control", "private, no-store")
      .send(await saveOccupancyDisplay(request.principal!.id, parsed.data));
  });
  app.get("/training/occupancy", training, async (request) => {
    const parsed = z
      .object({ studioId: historyInput.shape.studioId.optional() })
      .safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, "Choose a gym.");
    const { studioId } = parsed.data;
    const result = await overview(
      request.principal!.id,
      request.current?.user.role === "admin",
      Date.now(),
      studioId,
    );
    if (studioId !== undefined && !result.studio)
      throw new HttpError(404, "Gym is unavailable.");
    return result;
  });
  app.get("/training/occupancy/history", training, async (request, reply) => {
    const parsed = historyInput.safeParse(request.query);
    if (!parsed.success)
      throw new HttpError(400, "Choose a gym, date and forecast lead time.");
    const { studioId, date, lead } = parsed.data;
    const result = await occupancyHistory(
      studioId,
      request.current?.user.role === "admin",
      date,
      lead,
    );
    if (!result) throw new HttpError(404, "Gym is unavailable.");
    return reply.header("Cache-Control", "private, no-store").send(result);
  });
  app.get("/training/occupancy/export", training, async (request, reply) => {
    const parsed = historyExportInput.safeParse(request.query);
    if (!parsed.success)
      throw new HttpError(
        400,
        "Choose a gym, date range and forecast lead time.",
      );
    const { studioId, from, to, lead } = parsed.data;
    const daysBetween = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (daysBetween < 0 || daysBetween >= 366)
      throw new HttpError(400, "Choose a date range of up to 366 days.");
    const now = Date.now();
    const result = await occupancyRange(
      studioId,
      request.current?.user.role === "admin",
      from,
      to,
      lead,
      now,
    );
    if (!result) throw new HttpError(404, "Gym is unavailable.");
    // Keep large exports bounded; hourly archived comparisons are always included.
    const includeSnapshots = daysBetween < 31;
    const snapshots =
      includeSnapshots && result.slots.length
        ? await modelForecastSnapshots(
            studioId,
            result.slots[0].start,
            result.slots[result.slots.length - 1].start,
            now,
          )
        : [];
    const raw =
      includeSnapshots && result.slots.length
        ? await occupancyRawExport(
            studioId,
            result.slots[0].start,
            result.slots[result.slots.length - 1].start,
            now,
          )
        : null;
    const alternateLead = lead === 55 ? 175 : 55;
    const alternate = await occupancyRange(
      studioId,
      request.current?.user.role === "admin",
      from,
      to,
      alternateLead,
      now,
    );
    if (!alternate) throw new HttpError(404, "Gym is unavailable.");
    const serializeSnapshot = <
      T extends { issuedAt: number; targetStart: number },
    >(
      row: T,
    ) => ({
      ...row,
      issuedAt: new Date(row.issuedAt).toISOString(),
      targetStart: new Date(row.targetStart).toISOString(),
    });
    return reply
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        `attachment; filename="dacho-occupancy-${from}-to-${to}.json"`,
      )
      .send({
        studio: result.studio,
        from,
        to,
        leadMinutes: lead,
        exportedAt: new Date(now).toISOString(),
        modelSource: "reconstructed",
        archivedForecasts: result.archivedForecasts.map(serializeSnapshot),
        archivedScores: result.archivedScores,
        snapshotsIncluded: includeSnapshots,
        forecastSnapshots: includeSnapshots
          ? snapshots.map(serializeSnapshot)
          : null,
        raw,
        comparisons: [result, alternate].map((comparison, index) => ({
          leadMinutes: index === 0 ? lead : alternateLead,
          archivedForecasts:
            comparison.archivedForecasts.map(serializeSnapshot),
          archivedScores: comparison.archivedScores,
          hours: comparison.slots.map(({ start, model, provider, error }) => ({
            start: new Date(start).toISOString(),
            modelPercentage: model,
            providerPercentage: provider,
            error,
          })),
        })),
        hours: result.slots.map(({ start, recorded, samples, model }) => ({
          start: new Date(start).toISOString(),
          actualPercentage: recorded,
          modelPercentage: model,
          samples,
        })),
      });
  });
  app.put<{ Body: { studioId?: unknown } }>(
    "/training/occupancy/preference",
    training,
    async (request) => {
      const id = request.body?.studioId;
      const owner = request.principal!.id;
      const isAdmin = request.current?.user.role === "admin";
      if (id === null) {
        await postgresConnection().query(
          "DELETE FROM occupancy.preferences WHERE user_id=$1",
          [owner],
        );
        return overview(owner, isAdmin);
      }
      if (
        !Number.isSafeInteger(id) ||
        !(await studios()).some(
          (studio) =>
            studio.id === id && studio.enabled && (studio.shared || isAdmin),
        )
      )
        throw new HttpError(404, "Gym is unavailable.");
      await postgresConnection().query(
        `INSERT INTO occupancy.preferences VALUES ($1,$2) ON CONFLICT(user_id)
      DO UPDATE SET studio_id=excluded.studio_id`,
        [owner, id],
      );
      return overview(owner, isAdmin);
    },
  );
  app.put("/training/occupancy/bedtime", training, async (request) => {
    const parsed = bedtimeInput.safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(400, "Enter a bedtime in HH:MM format or clear it.");
    const owner = request.principal!.id;
    await saveBedtime(owner, parsed.data.bedtime);
    return overview(owner, request.current?.user.role === "admin");
  });
  app.get("/admin/occupancy", admin, async () => adminOverview());
  app.get("/admin/occupancy/directory", admin, publicDirectory);
  app.put("/admin/occupancy/credentials", admin, async (request) => {
    const parsed = credentialInput.safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(400, "Enter your GYMPOD email and password.");
    await saveCredentials(parsed.data);
    return adminOverview();
  });
  app.delete("/admin/occupancy/credentials", admin, async () => {
    await saveCredentials(null);
    return adminOverview();
  });
  app.put("/admin/occupancy/studio", admin, async (request) => {
    const parsed = config.safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(
        400,
        "Enter a studio name, numeric ID, tenant and IANA time zone.",
      );
    const data = parsed.data;
    if (data.shared && !data.enabled)
      throw new HttpError(400, "Enable collection before sharing this studio.");
    await inTransaction(postgresPool(), async (client) => {
      await client.query(
        "INSERT INTO integrations.connections (provider,retry_at) VALUES ('mysports',to_timestamp(0)) ON CONFLICT DO NOTHING",
      );
      await assertConnectionIdle(client, "mysports");
      await client.query(
        `
        INSERT INTO occupancy.studios AS studio (connection_id,tenant,external_id,name,time_zone,enabled,shared)
        VALUES ('mysports',$1,$2,$3,$4,$5,$6) ON CONFLICT (connection_id,tenant,external_id) DO UPDATE SET
          name=excluded.name,time_zone=excluded.time_zone,enabled=excluded.enabled,shared=excluded.shared,
          next_run=CASE WHEN excluded.enabled AND (NOT studio.enabled OR studio.last_result='unavailable')
            THEN to_timestamp(0) ELSE studio.next_run END
      `,
        [
          data.tenant,
          data.externalId,
          data.name,
          data.timeZone,
          data.enabled,
          data.shared,
        ],
      );
    });
    return adminOverview();
  });
  app.post("/admin/occupancy/reauthenticate", admin, async () => {
    await reauthenticate();
    return adminOverview();
  });
}
