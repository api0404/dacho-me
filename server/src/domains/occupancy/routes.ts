import { claimConnectionRun,finishConnectionRun } from "../../integrations/runtime/runs.js";
import { startPoller } from "../../integrations/runtime/poller.js";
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
import { seal, unseal } from "../../shared/credential-seal.js";
import {
  currentHour,
  directoryTenant,
  MySports,
  ProviderError,
  todayHours,
  weeklyForecast,
  type MemberSession,
} from "./mysports.js";
import {
  claimStudio,
  connection,
  modelForecastSnapshots,
  needsProviderForecast,
  occupancyHistory,
  occupancyDisplay,
  saveOccupancyDisplay,
  occupancyRange,
  occupancyRawExport,
  overview,
  pollInterval,
  saveForecast,
  saveObservation,
  saveBedtime,
  studios,
  type Studio,
} from "./storage.js";

const connectionScope = "global:occupancy:mysports";
const secretField = "member-session";
const credentialField = "member-credentials";
const ceiling = 60 * 60_000;
let running: Promise<void> | undefined;

const credentialInput = z.object({
  username: z.string().trim().email().max(254),
  password: z.string().min(1).max(1024),
});

function credentials(encrypted: string | null) {
  if (!encrypted) return null;
  try {
    return credentialInput.parse(
      JSON.parse(unseal(connectionScope, credentialField, encrypted)),
    );
  } catch {
    return null;
  }
}

async function openSession() {
  const encrypted = (await connection()).session_secret;
  if (!encrypted) return {};
  try {
    return JSON.parse(
      unseal(connectionScope, secretField, encrypted),
    ) as MemberSession;
  } catch {
    return {};
  }
}

function storeSession(provider: MySports) {
  return postgresConnection().query(
    "UPDATE integrations.connections SET session_secret=$1 WHERE id='mysports'",
    [
      provider.hasSession
        ? seal(connectionScope, secretField, JSON.stringify(provider.session))
        : null,
    ],
  );
}

async function authenticate(
  provider: MySports,
  studio: Studio,
  auth: { username: string; password: string },
) {
  try {
    await provider.login(studio.tenant, auth.username, auth.password);
    await storeSession(provider);
    await postgresConnection().query(
      "UPDATE integrations.connections SET state='connected',retry_at=to_timestamp(0) WHERE id='mysports'",
    );
  } catch (error) {
    const status = error instanceof ProviderError ? error.status : 502;
    await postgresConnection().query(
      `UPDATE integrations.connections SET state=$1,retry_at=$2 WHERE id='mysports'`,
      [
        status === 401 || status === 403
          ? "reauthentication-required"
          : "unavailable",
        new Date(
          Math.max(
            Date.now() + pollInterval,
            error instanceof ProviderError ? (error.retryAt ?? 0) : 0,
          ),
        ),
      ],
    );
    throw error;
  }
}

async function collect(
  studio: Studio,
  auth: { username: string; password: string },
) {
  let provider = new MySports(await openSession());
  try {
    const hadSession = provider.hasSession;
    if (!hadSession) await authenticate(provider, studio, auth);
    async function read() {
      if (!studio.last_success) {
        const visibility = await provider.utilization(studio, "reveal");
        if ((visibility as { value?: boolean } | null)?.value !== true)
          throw new ProviderError(403);
      }
      return provider.utilization(studio, "v2/today");
    }
    let value: unknown;
    try {
      value = await read();
    } catch (error) {
      if (!(error instanceof ProviderError) || error.status !== 401)
        throw error;
      provider = new MySports({});
      await storeSession(provider);
      try {
        if (!hadSession) throw error;
        await authenticate(provider, studio, auth);
        value = await read();
      } catch (afterLogin) {
        if (afterLogin instanceof ProviderError && afterLogin.status === 401)
          await postgresConnection()
            .query(`UPDATE integrations.connections SET state='reauthentication-required',
            session_secret=NULL WHERE id='mysports'`);
        throw afterLogin;
      }
    }
    const now = Date.now();
    const hours = todayHours(value);
    const current = currentHour(hours, now);
    await saveObservation(studio, now, current);
    await storeSession(provider);
    await postgresConnection().query(
      `UPDATE integrations.connections SET state='connected',last_success=$1,retry_at=to_timestamp(0) WHERE id='mysports'`,
      [new Date(now)],
    );
    if (current && studio.forecast_due <= now) {
      if (!(await needsProviderForecast(studio, now))) {
        await postgresConnection().query(
          "UPDATE occupancy.studios SET forecast_due=$1 WHERE id=$2",
          [new Date(now + 24 * ceiling), studio.id],
        );
        return {state:"success"};
      }
      try {
        const week = await provider.utilization(studio, "v2/historic/week");
        const issued = Date.now();
        await saveForecast(
          studio,
          issued,
          weeklyForecast(week, issued, current.start, studio.time_zone),
        );
        await storeSession(provider);
      } catch (error) {
        if (error instanceof ProviderError) {
          if (error.status === 429)
            await postgresConnection().query(
              "UPDATE integrations.connections SET retry_at=$1 WHERE id='mysports'",
              [
                new Date(
                  Math.max(Date.now() + pollInterval, error.retryAt ?? 0),
                ),
              ],
            );
          if (error.status === 403 || error.status === 404)
            await postgresConnection().query(
              "UPDATE occupancy.studios SET forecast_due=$1 WHERE id=$2",
              [new Date(Date.now() + 24 * ceiling), studio.id],
            );
        }
      }
    }
    return {state:"success"};
  } catch (error) {
    const now = Date.now();
    const status = error instanceof ProviderError ? error.status : 502;
    const delay = Math.min(
      ceiling,
      pollInterval * 2 ** Math.min(studio.failures, 5),
    );
    const unavailable = status === 403 || status === 404;
    const next = unavailable
      ? "infinity"
      : new Date(
          Math.max(
            now + delay,
            error instanceof ProviderError ? (error.retryAt ?? 0) : 0,
          ),
        );
    const result =
      status === 429
        ? "rate-limited"
        : unavailable
          ? "unavailable"
          : status === 401
            ? "reauthentication-required"
            : "failed";
    await postgresConnection().query(
      `UPDATE occupancy.studios SET last_result=$1,failures=failures+1,next_run=$2 WHERE id=$3`,
      [result, next, studio.id],
    );
    if (status === 429)
      await postgresConnection().query(
        "UPDATE integrations.connections SET retry_at=$1 WHERE id='mysports'",
        [next],
      );
    return {state:"failed",error:result};
  }
}

function runDue() {
  running ??= (async () => {
    const work:{studio?:Studio}={};
    const claim=await inTransaction(postgresPool(),client=>claimConnectionRun(client,null,"mysports",{
      trigger:"scheduled",leaseMs:300000,blockedStates:["reauthentication-required"],
      beforeStart:async row=>{
        if(!credentials(row.credential_secret))return false;
        work.studio=await claimStudio(Date.now());return !!work.studio;
      },
    }));
    const studio=work.studio;
    if(claim.kind!=="claimed"||!studio)return;
    const runId=claim.runId,auth=credentials(claim.row.credential_secret);
    try{
      if(!auth)throw new Error("Missing credentials");
      const outcome=await collect(studio,auth);
      await inTransaction(postgresPool(),client=>finishConnectionRun(client,null,"mysports",runId,{state:outcome.state,error:outcome.error??null,result:{studioId:studio.id}}));
    }catch{
      await inTransaction(postgresPool(),client=>finishConnectionRun(client,null,"mysports",runId,{state:"failed",error:"unavailable"}));
    }

  })().finally(() => {
    running = undefined;
  });
  return running;
}

export function startOccupancyScheduler() {
  return startPoller({
    intervalMs: 30_000, immediate: true,
    errorMessage: "Gym occupancy scheduler failed.",
    poll: runDue,
    drain: async () => { await running; },
  });
}

const config = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{1,60}$/),
  externalId: z.string().regex(/^\d{1,20}$/),
  name: z.string().trim().min(1).max(100),
  timeZone: z
    .string()
    .max(80)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }),
  enabled: z.boolean(),
  shared: z.boolean(),
});

const directoryStudio = z.object({
  id: z
    .union([
      z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      config.shape.externalId,
    ])
    .transform(String),
  name: config.shape.name,
  zoneId: config.shape.timeZone,
  address: z.object({ city: z.string().trim().max(100).nullish() }).nullish(),
});

async function publicDirectory() {
  try {
    const response = await new MySports({}).publicStudios();
    if (!Array.isArray(response)) throw new ProviderError(502);
    const unique = new Map<
      string,
      {
        tenant: string;
        externalId: string;
        name: string;
        timeZone: string;
        city: string;
      }
    >();
    for (const raw of response) {
      const studio = directoryStudio.safeParse(raw);
      if (!studio.success) continue;
      const { id, name, zoneId, address } = studio.data;
      unique.set(id, {
        tenant: directoryTenant,
        externalId: id,
        name,
        timeZone: zoneId,
        city: address?.city ?? "",
      });
    }
    if (response.length && !unique.size) throw new ProviderError(502);
    return {
      studios: [...unique.values()].sort((a, b) =>
        a.name.localeCompare(b.name, "de"),
      ),
    };
  } catch {
    throw new HttpError(502, "Could not load the GYMPOD studio directory.");
  }
}

async function adminOverview() {
  const [state, available] = await Promise.all([connection(), studios()]);
  const configured = !!credentials(state.credential_secret);
  return {
    connection: {
      configured,
      status: configured ? state.state : "not-configured",
      lastSuccessfulSync: state.last_success,
      retryAt: state.retry_at || null,
    },
    studios: available.map((studio) => ({
      id: studio.id,
      tenant: studio.tenant,
      externalId: studio.external_id,
      name: studio.name,
      timeZone: studio.time_zone,
      enabled: !!studio.enabled,
      shared: !!studio.shared,
      lastSuccessfulSync: studio.last_success,
      lastResult: studio.last_result,
    })),
  };
}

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
    return reply.header("Cache-Control", "private, no-store").send(
      await occupancyDisplay(request.principal!.id),
    );
  });
  app.put("/training/occupancy/display", training, async (request, reply) => {
    const parsed = z.object({
      unit: z.enum(["people", "percent"]),
      capacity: z.number().int().min(1).max(10000),
    }).safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "Choose an occupancy unit and a capacity of 1–10000 people.");
    return reply.header("Cache-Control", "private, no-store").send(
      await saveOccupancyDisplay(request.principal!.id, parsed.data),
    );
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
    await saveCredentials(
      seal(connectionScope, credentialField, JSON.stringify(parsed.data)),
    );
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
    const state = await connection();
    if (!credentials(state.credential_secret))
      throw new HttpError(409, "Save the GYMPOD credentials first.");
    if (running)
      throw new HttpError(
        409,
        "A gym synchronization is running. Try again shortly.",
      );
    if (state.retry_at > Date.now())
      throw new HttpError(429, "Wait until the current retry window ends.");
    if (!(await studios()).some((studio) => studio.enabled))
      throw new HttpError(409, "Enable an authorized gym first.");
    await inTransaction(postgresPool(), async (client) => {
      await client.query(`UPDATE integrations.connections SET session_secret=NULL,state='disconnected',retry_at=to_timestamp(0)
        WHERE id='mysports'`);
      await client.query(
        "UPDATE occupancy.studios SET next_run=to_timestamp(0),forecast_due=to_timestamp(0) WHERE enabled",
      );
    });
    await runDue();
    return adminOverview();
  });
}

async function saveCredentials(encrypted: string | null) {
  if (running)
    throw new HttpError(
      409,
      "A gym synchronization is running. Try again shortly.",
    );
  await inTransaction(postgresPool(), async (client) => {
    await client.query(
      `
      INSERT INTO integrations.connections (provider,credential_secret,retry_at) VALUES ('mysports',$1,to_timestamp(0))
      ON CONFLICT (id) DO UPDATE SET credential_secret=excluded.credential_secret,
        session_secret=NULL,state='disconnected',retry_at=to_timestamp(0)
    `,
      [encrypted],
    );
    await client.query(
      "UPDATE occupancy.studios SET next_run=to_timestamp(0),forecast_due=to_timestamp(0) WHERE enabled",
    );
  });
}
