import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { calendarFor, shiftDay } from "../../shared/calendar.js";
import {
  localHour,
  nextLocalHour,
  type Forecast,
  type Hour,
  type StudioIdentity,
} from "./import-contract.js";
import { recommendationHorizon, recommendTraining } from "./recommendations.js";
import { readAdaptiveOccupancy } from "./adaptive-storage.js";
import {
  accuracyHistory,
  complete,
  evaluateForecasts,
  forecastAt,
  forecastCutoff,
  forecastLeads,
  freshReading,
  hasWeekOfCoverage,
  historicalProfile,
  hour,
  metrics,
  profileHistory,
  type HourlyObservation,
  type LiveReading,
} from "./forecast.js";

export const pollInterval = 5 * 60_000;
export const occupancyModelVersion = "1";
const snapshotHorizonHours = 6;
const snapshotMaxAge = 2 * pollInterval;
const at = (ms: number) => new Date(ms);
const epoch = (column: string, label = column) =>
  `(EXTRACT(EPOCH FROM ${column}) * 1000)::float8 AS "${label}"`;

export interface Studio extends StudioIdentity {
  id: number;
  name: string;
  enabled: boolean;
  shared: boolean;
  next_run: number;
  last_attempt: number | null;
  last_success: number | null;
  last_result: string | null;
  forecast_due: number;
  failures: number;
}
export interface Connection {
  credential_secret: string | null;
  session_secret: string | null;
  state: string;
  last_success: number | null;
  retry_at: number;
}

const studioColumns =
  "id::float8,tenant,external_id,name,time_zone,enabled,shared,last_result,failures," +
  ["next_run", "last_attempt", "last_success", "forecast_due"]
    .map((column) => epoch(column))
    .join(",");

export async function connection() {
  const { rows } = await postgresConnection().query<Connection>(`
    SELECT credential_secret,session_secret,state,${epoch("last_success")},${epoch("coalesce(retry_at,to_timestamp(0))", "retry_at")}
    FROM integrations.connections WHERE id='mysports'
  `);
  return (
    rows[0] ?? {
      credential_secret: null,
      session_secret: null,
      state: "disconnected",
      last_success: null,
      retry_at: 0,
    }
  );
}

export async function studios() {
  return (
    await postgresConnection().query<Studio>(
      `SELECT ${studioColumns} FROM occupancy.studios ORDER BY name,id`,
    )
  ).rows;
}

export async function claimStudio(now: number) {
  const { rows } = await postgresConnection().query<Studio>(
    `
    UPDATE occupancy.studios SET last_attempt=$1,next_run=$2
    WHERE id=(
      SELECT id FROM occupancy.studios WHERE enabled AND next_run <= $1 ORDER BY next_run,id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    RETURNING ${studioColumns}
  `,
    [at(now), at(now + 2 * pollInterval)],
  );
  return rows[0];
}

export async function saveObservation(
  studio: Studio,
  now: number,
  current: Hour | null,
) {
  await inTransaction(postgresPool(), async (client) => {
    const pollSlot = Math.floor(now / pollInterval) * pollInterval;
    if (current) {
      const insert = await client.query(
        `
        INSERT INTO occupancy.observations (studio_id,poll_slot,sampled_at,hour_start,hour_end,percentage)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (studio_id,poll_slot) DO NOTHING
      `,
        [
          studio.id,
          at(pollSlot),
          at(now),
          at(current.start),
          at(current.end),
          current.percentage,
        ],
      );
      if (insert.rowCount)
        await saveModelForecasts(studio, now, pollSlot, current);
    }
    await client.query(
      `
      UPDATE occupancy.studios SET last_success=$1,last_result=$2,failures=0,next_run=$3
      WHERE id=$4 AND enabled
    `,
      [
        at(now),
        current ? "valid" : "missing",
        at(pollSlot + pollInterval),
        studio.id,
      ],
    );
  });
}

export async function saveForecast(
  studio: Studio,
  issued: number,
  rows: Forecast[],
) {
  const forecasts = rows
    .filter((row) => row.start > issued)
    .map((row) => {
      const interval = row.start - issued > 36 * hour ? 24 * hour : hour;
      return {
        issued_hour: at(Math.floor(issued / interval) * interval),
        target_start: at(row.start),
        percentage: row.percentage,
      };
    });
  await inTransaction(postgresPool(), async (client) => {
    await client.query(
      `
      INSERT INTO occupancy.provider_forecasts (studio_id,issued_hour,issued_at,target_start,percentage)
      SELECT $1,f.issued_hour,$2,f.target_start,f.percentage FROM
        jsonb_to_recordset($3::jsonb) AS f(issued_hour timestamptz,target_start timestamptz,percentage float8)
      ON CONFLICT (studio_id,issued_hour,target_start) DO NOTHING
    `,
      [studio.id, at(issued), JSON.stringify(forecasts)],
    );
    await client.query(
      "UPDATE occupancy.studios SET forecast_due=$1 WHERE id=$2",
      [at((Math.floor(issued / hour) + 1) * hour), studio.id],
    );
  });
}

async function observations(id: number, since: number, now: number) {
  return (
    await postgresConnection().query<HourlyObservation>(
      `
    SELECT ${epoch("hour_start", "start")},${epoch("max(hour_end)", "end")},${epoch("max(sampled_at)", "lastSampledAt")},
      AVG(percentage) AS percentage,COUNT(*)::int AS samples FROM occupancy.observations
    WHERE studio_id=$1 AND hour_start >= $2 AND sampled_at <= $3 GROUP BY hour_start ORDER BY hour_start
  `,
      [id, at(since), at(now)],
    )
  ).rows;
}

type ArchivedModelForecast = {
  issuedAt: number;
  targetStart: number;
  modelVersion: string;
  percentage: number;
};

async function saveModelForecasts(
  studio: Studio,
  issuedAt: number,
  pollSlot: number,
  current: Hour,
) {
  const profile = historicalProfile(
    await observations(studio.id, issuedAt - profileHistory - hour, issuedAt),
    studio.time_zone,
  );
  const live: LiveReading = {
    percentage: current.percentage,
    sampledAt: issuedAt,
    hourStart: current.start,
    hourEnd: current.end,
  };
  const rows = [];
  let target = nextLocalHour(issuedAt, studio.time_zone);
  for (
    let i = 0;
    i < snapshotHorizonHours;
    i++, target = nextLocalHour(target, studio.time_zone)
  ) {
    const percentage = forecastAt(profile, target, issuedAt, live);
    if (percentage !== null)
      rows.push({ target_start: at(target), percentage });
  }
  await postgresConnection().query(
    `
    INSERT INTO occupancy.model_forecasts (studio_id,poll_slot,issued_at,target_start,model_version,percentage)
    SELECT $1,$2,$3,f.target_start,$4,f.percentage FROM jsonb_to_recordset($5::jsonb)
      AS f(target_start timestamptz,percentage float8)
    ON CONFLICT (studio_id,poll_slot,target_start) DO NOTHING
  `,
    [
      studio.id,
      at(pollSlot),
      at(issuedAt),
      occupancyModelVersion,
      JSON.stringify(rows),
    ],
  );
}

export async function modelForecastSnapshots(
  studioId: number,
  first: number,
  last: number,
  now: number,
) {
  return (
    await postgresConnection().query<ArchivedModelForecast>(
      `
    SELECT ${epoch("issued_at", "issuedAt")},${epoch("target_start", "targetStart")},model_version AS "modelVersion",percentage
    FROM occupancy.model_forecasts WHERE studio_id=$1 AND target_start BETWEEN $2 AND $3 AND issued_at <= $4
    ORDER BY target_start,issued_at
  `,
      [studioId, at(first), at(last), at(now)],
    )
  ).rows;
}

export async function occupancyRawExport(
  studioId: number,
  first: number,
  last: number,
  now: number,
) {
  const params = [studioId, at(first), at(last), at(now)];
  const [observed, forecasts] = await Promise.all([
    postgresConnection().query(
      `
      SELECT ${epoch("sampled_at", "sampledAt")},${epoch("hour_start", "targetStart")},percentage
      FROM occupancy.observations WHERE studio_id=$1 AND hour_start BETWEEN $2 AND $3 AND sampled_at <= $4
      ORDER BY sampled_at
    `,
      params,
    ),
    postgresConnection().query(
      `
      SELECT ${epoch("issued_at", "issuedAt")},${epoch("target_start", "targetStart")},percentage
      FROM occupancy.provider_forecasts WHERE studio_id=$1 AND target_start BETWEEN $2 AND $3 AND issued_at <= $4
      ORDER BY target_start,issued_at
    `,
      params,
    ),
  ]);
  return { observations: observed.rows, providerForecasts: forecasts.rows };
}

/** Every stored reading per local day, on a grid of five-minute slots so that gaps stay visible. */
export async function occupancyReadings(
  studioId: number,
  admin: boolean,
  from: string,
  to: string,
  now: number,
) {
  const studio = (await studios()).find(
    (row) => row.id === studioId && row.enabled && (admin || row.shared),
  );
  if (!studio) return null;
  const calendar = calendarFor(studio.time_zone);
  const { rows } = await postgresConnection().query<{
    slot: number;
    sampledAt: number;
    percentage: number;
  }>(
    `
    SELECT ${epoch("poll_slot", "slot")},${epoch("sampled_at", "sampledAt")},percentage
    FROM occupancy.observations WHERE studio_id=$1 AND poll_slot >= $2 AND poll_slot < $3 AND sampled_at <= $4
    ORDER BY poll_slot
  `,
    [
      studioId,
      at(calendar.startOfDay(from)),
      at(calendar.startOfDay(shiftDay(to, 1))),
      at(now),
    ],
  );
  const bySlot = new Map(rows.map((row) => [row.slot, row]));
  const days = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const start = calendar.startOfDay(day),
      end = Math.min(calendar.startOfDay(shiftDay(day, 1)), now + 1);
    const slots = [];
    for (let slot = start; slot < end; slot += pollInterval)
      slots.push(bySlot.get(slot));
    const read = slots.filter((row) => row !== undefined);
    if (!read.length) continue;
    days.push({
      day,
      start: at(start).toISOString(),
      readings: read.length,
      maxDelaySeconds: Math.round(
        Math.max(...read.map((row) => row.sampledAt - row.slot)) / 1000,
      ),
      percentages: slots.map((row) => row?.percentage ?? null),
    });
  }
  return {
    studio: { id: studio.id, name: studio.name, timeZone: studio.time_zone },
    slotMinutes: pollInterval / 60_000,
    days,
  };
}

async function latestReading(studioId: number, now: number) {
  const { rows } = await postgresConnection().query<LiveReading>(
    `
    SELECT percentage,${epoch("sampled_at", "sampledAt")},${epoch("hour_start", "hourStart")},${epoch("hour_end", "hourEnd")}
    FROM occupancy.observations WHERE studio_id=$1 AND poll_slot <= $2 AND sampled_at <= $3
    ORDER BY poll_slot DESC LIMIT 1
  `,
    [studioId, at(Math.floor(now / pollInterval) * pollInterval), at(now)],
  );
  return rows[0] ?? null;
}

type ComparisonRow = {
  start: number;
  issued: number;
  reading: LiveReading | null;
  provider: number | null;
  model: ArchivedModelForecast | null;
};

async function comparisons(
  studioId: number,
  slots: { start: number; issued: number }[],
) {
  if (!slots.length) return [];
  return (
    await postgresConnection().query<ComparisonRow>(
      `
    SELECT ${epoch("s.start", "start")},${epoch("s.issued", "issued")},reading.value AS reading,provider.percentage AS provider,model.value AS model
    FROM jsonb_to_recordset($2::jsonb) AS s(start timestamptz,issued timestamptz,poll timestamptz,oldest timestamptz)
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object('percentage',percentage,'sampledAt',EXTRACT(EPOCH FROM sampled_at)*1000,
        'hourStart',EXTRACT(EPOCH FROM hour_start)*1000,'hourEnd',EXTRACT(EPOCH FROM hour_end)*1000) AS value
      FROM occupancy.observations WHERE studio_id=$1 AND poll_slot <= s.poll AND sampled_at <= s.issued
      ORDER BY poll_slot DESC LIMIT 1
    ) reading ON true
    LEFT JOIN LATERAL (
      SELECT percentage FROM occupancy.provider_forecasts WHERE studio_id=$1 AND target_start=s.start AND issued_at <= s.issued
      ORDER BY issued_at DESC LIMIT 1
    ) provider ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object('issuedAt',EXTRACT(EPOCH FROM issued_at)*1000,'targetStart',EXTRACT(EPOCH FROM target_start)*1000,
        'modelVersion',model_version,'percentage',percentage) AS value
      FROM occupancy.model_forecasts WHERE studio_id=$1 AND target_start=s.start AND issued_at BETWEEN s.oldest AND s.issued
      ORDER BY issued_at DESC LIMIT 1
    ) model ON true
  `,
      [
        studioId,
        JSON.stringify(
          slots.map(({ start, issued }) => ({
            start: at(start),
            issued: at(issued),
            poll: at(Math.floor(issued / pollInterval) * pollInterval),
            oldest: at(issued - snapshotMaxAge),
          })),
        ),
      ],
    )
  ).rows;
}

export async function needsProviderForecast(studio: Studio, now: number) {
  return !hasWeekOfCoverage(
    await observations(studio.id, now - profileHistory, now),
    now,
    studio.time_zone,
  );
}

const accuracyCache = new Map<
  number,
  {
    hourStart: number;
    zone: string;
    scores: ReturnType<typeof evaluateForecasts>;
  }
>();
async function forecastAccuracy(
  studio: Studio,
  history: HourlyObservation[],
  now: number,
  hourStart: number,
  profile: ReturnType<typeof historicalProfile>,
) {
  const cached = accuracyCache.get(studio.id);
  if (cached?.hourStart === hourStart && cached.zone === studio.time_zone)
    return cached.scores;
  const inputs = history
    .filter((row) => row.start >= now - accuracyHistory && complete(row, now))
    .flatMap((row) =>
      forecastLeads.map((lead) => ({
        start: row.start,
        issued: forecastCutoff(row.start, lead),
      })),
    );
  const rows = await comparisons(studio.id, inputs);
  const readings = new Map(rows.map((row) => [row.issued, row.reading]));
  const providers = new Map(
    rows.map((row) => [`${row.start}:${row.issued}`, row.provider]),
  );
  const scores = evaluateForecasts(
    history,
    profile,
    now,
    (issued) => readings.get(issued) ?? null,
    (target, issued) => providers.get(`${target}:${issued}`) ?? null,
  );
  if (accuracyCache.size >= 32) accuracyCache.clear();
  accuracyCache.set(studio.id, { hourStart, zone: studio.time_zone, scores });
  return scores;
}

export async function saveBedtime(userId: string, bedtime: string | null) {
  if (bedtime === null)
    await postgresConnection().query(
      "DELETE FROM occupancy.bedtimes WHERE user_id=$1",
      [userId],
    );
  else
    await postgresConnection().query(
      `
    INSERT INTO occupancy.bedtimes (user_id,bedtime) VALUES ($1,$2)
    ON CONFLICT (user_id) DO UPDATE SET bedtime=excluded.bedtime
  `,
      [userId, bedtime],
    );
}

export async function occupancyRange(
  studioId: number,
  admin: boolean,
  from: string,
  to: string,
  leadMinutes: number,
  now: number,
) {
  const studio = (await studios()).find(
    (row) => row.id === studioId && row.enabled && (admin || row.shared),
  );
  if (!studio) return null;
  const zone = studio.time_zone;
  const start = Date.parse(from) - 24 * hour,
    end = Date.parse(to) + 48 * hour;
  const history = await observations(
    studio.id,
    start - profileHistory,
    Math.min(now, end),
  );
  const profile = historicalProfile(history, zone);
  const actuals = new Map(history.map((row) => [row.start, row]));
  const targets = [];
  for (
    let target = nextLocalHour(start, zone);
    target < end;
    target = nextLocalHour(target, zone)
  ) {
    const date = localHour(target, zone).date;
    if (date >= from && date <= to) targets.push(target);
  }
  const input = targets
    .filter((start) => start <= now)
    .map((start) => ({ start, issued: forecastCutoff(start, leadMinutes) }));
  const forecasts = new Map(
    (await comparisons(studioId, input)).map((row) => [row.start, row]),
  );
  const archivedForecasts: (ArchivedModelForecast & {
    error: number | null;
  })[] = [];
  const archivedErrors = new Map<string, number[]>();
  const slots = targets.map((start) => {
    const actual = actuals.get(start);
    const comparison = forecasts.get(start);
    const model = comparison
      ? forecastAt(profile, start, comparison.issued, comparison.reading)
      : null;
    const provider = comparison?.provider ?? null;
    const error =
      actual && model !== null && complete(actual, now)
        ? model - actual.percentage
        : null;
    const snapshot = comparison?.model;
    if (snapshot) {
      const error =
        actual && complete(actual, now)
          ? snapshot.percentage - actual.percentage
          : null;
      archivedForecasts.push({ ...snapshot, error });
      if (error !== null) {
        const errors = archivedErrors.get(snapshot.modelVersion) ?? [];
        errors.push(error);
        archivedErrors.set(snapshot.modelVersion, errors);
      }
    }
    return {
      start,
      recorded: actual?.percentage ?? null,
      samples: actual?.samples ?? 0,
      model,
      provider,
      error,
    };
  });
  const archivedScores = [...archivedErrors].map(([modelVersion, errors]) => ({
    modelVersion,
    score: metrics(errors),
  }));
  return {
    studio: { id: studio.id, name: studio.name, timeZone: zone },
    slots,
    archivedForecasts,
    archivedScores,
  };
}

export async function occupancyHistory(
  studioId: number,
  admin: boolean,
  date: string,
  leadMinutes: number,
  now = Date.now(),
) {
  const result = await occupancyRange(
    studioId,
    admin,
    date,
    date,
    leadMinutes,
    now,
  );
  if (!result) return null;
  const zone = result.studio.timeZone;
  const {
    rows: [row],
  } = await postgresConnection().query<{ start: number | null }>(
    `SELECT ${epoch("min(hour_start)", "start")} FROM occupancy.observations WHERE studio_id=$1`,
    [studioId],
  );
  const errors = result.slots.flatMap((slot) =>
    slot.error === null ? [] : [slot.error],
  );
  return {
    date,
    firstDate: row.start === null ? null : localHour(row.start, zone).date,
    today: localHour(now, zone).date,
    slots: result.slots,
    score: metrics(errors),
    archivedForecasts: result.archivedForecasts,
    archivedScores: result.archivedScores,
  };
}

export type OccupancyDisplay = { unit: "people" | "percent"; capacity: number };

export async function occupancyDisplay(
  userId: string,
): Promise<OccupancyDisplay> {
  const result = await postgresConnection().query<OccupancyDisplay>(
    "SELECT unit, capacity FROM occupancy.display_preferences WHERE user_id=$1",
    [userId],
  );
  return result.rows[0] ?? { unit: "people", capacity: 25 };
}

export async function saveOccupancyDisplay(
  userId: string,
  display: OccupancyDisplay,
) {
  await postgresConnection().query(
    `INSERT INTO occupancy.display_preferences (user_id,unit,capacity)
     VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET unit=excluded.unit, capacity=excluded.capacity`,
    [userId, display.unit, display.capacity],
  );
  return display;
}

export async function overview(
  userId: string,
  admin: boolean,
  now = Date.now(),
  requestedStudio?: number,
) {
  const [available, preference, bedtimes, display] = await Promise.all([
    studios(),
    postgresConnection().query<{ studio_id: number }>(
      "SELECT studio_id::float8 FROM occupancy.preferences WHERE user_id=$1",
      [userId],
    ),
    postgresConnection().query<{ bedtime: string }>(
      "SELECT bedtime FROM occupancy.bedtimes WHERE user_id=$1",
      [userId],
    ),
    occupancyDisplay(userId),
  ]);
  const allowed = available.filter(
    (studio) => studio.enabled && (admin || studio.shared),
  );
  const choices = allowed.map((studio) => ({
    id: studio.id,
    name: studio.name,
    timeZone: studio.time_zone,
  }));
  const studio = allowed.find(
    (row) => row.id === (requestedStudio ?? preference.rows[0]?.studio_id),
  );
  const bedtime = bedtimes.rows[0]?.bedtime ?? null;
  if (!studio) return { studios: choices, studio: null, bedtime, display };
  const [latest, history] = await Promise.all([
    latestReading(studio.id, now),
    observations(studio.id, now - profileHistory - accuracyHistory, now),
  ]);
  const live =
    studio.last_result === "valid" ? freshReading(latest, now) : null;
  const state =
    studio.last_result === "missing" || !latest
      ? "missing"
      : live
        ? "valid"
        : "stale";
  const local = localHour(now, studio.time_zone);
  const profile = historicalProfile(history, studio.time_zone);
  const observed = history
    .filter((row) => localHour(row.start, studio.time_zone).date === local.date)
    .map(({ start, percentage, samples }) => ({ start, percentage, samples }));
  const start =
    live?.hourStart ??
    Math.floor(now / 60_000) * 60_000 - local.minute * 60_000;
  const slots = [];
  for (
    let target = nextLocalHour(now, studio.time_zone);
    ;
    target = nextLocalHour(target, studio.time_zone)
  ) {
    const today = localHour(target, studio.time_zone).date === local.date,
      soon = target <= now + recommendationHorizon;
    if (!today && !soon) break;
    slots.push({
      start: target,
      today,
      soon,
      baseline: forecastAt(profile, target, now, live),
    });
  }
  const fallback = hasWeekOfCoverage(history, now, studio.time_zone)
    ? []
    : await comparisons(
        studio.id,
        slots
          .filter((slot) => slot.baseline === null)
          .map((slot) => ({ start: slot.start, issued: now })),
      );
  const provider = new Map(fallback.map((row) => [row.start, row.provider]));
  const output = slots.map(({ today, soon, ...prediction }) => ({
    today,
    soon,
    prediction: {
      ...prediction,
      provider: provider.get(prediction.start) ?? null,
    },
  }));
  const recommendation = recommendTraining(
    output.filter((slot) => slot.soon).map((slot) => slot.prediction),
    live?.percentage ?? null,
    now,
    bedtime,
    studio.time_zone,
  );
  return {
    studios: choices,
    studio: { id: studio.id, name: studio.name, timeZone: studio.time_zone },
    state,
    latest,
    lastSuccessfulSync: studio.last_success,
    observed,
    forecasts: output
      .filter((slot) => slot.today)
      .map((slot) => slot.prediction),
    bedtime,
    display,
    recommendation,
    accuracy: await forecastAccuracy(studio, history, now, start, profile),
    // Without a live reading there is no estimate, but the learned scale still
    // applies to the forecasts.
    experimental: await readAdaptiveOccupancy(
      userId,
      studio.id,
      display.capacity,
      now,
    ).catch(() => {
      console.error("Experimental gym occupancy estimate unavailable.");
      return null;
    }),
  };
}
