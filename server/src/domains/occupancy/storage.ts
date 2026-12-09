import { db } from "../../shared/database.js";
import { localHour, nextLocalHour, type Forecast, type Hour, type StudioIdentity } from "./mysports.js";
import { recommendationHorizon, recommendTraining } from "./recommendations.js";
import { accuracyHistory, complete, evaluateForecasts, forecastAt, forecastCutoff, freshReading, hasWeekOfCoverage,
  historicalProfile, hour, metrics, profileHistory,
  type HourlyObservation, type LiveReading } from "./forecast.js";

export const pollInterval = 5 * 60_000;
// Bump whenever the own forecasting algorithm or its parameters change.
export const occupancyModelVersion = "1";
const snapshotHorizonHours = 6;
const snapshotMaxAge = 2 * pollInterval;

db.exec(`
  CREATE TABLE IF NOT EXISTS occupancy_connections (
    id TEXT PRIMARY KEY, credential_secret TEXT, session_secret TEXT, state TEXT NOT NULL DEFAULT 'disconnected',
    last_success INTEGER, retry_at INTEGER NOT NULL DEFAULT 0
  );
  INSERT OR IGNORE INTO occupancy_connections (id) VALUES ('mysports');
  CREATE TABLE IF NOT EXISTS occupancy_studios (
    id INTEGER PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES occupancy_connections(id),
    tenant TEXT NOT NULL, external_id TEXT NOT NULL, name TEXT NOT NULL, time_zone TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0,
    next_run INTEGER NOT NULL DEFAULT 0, last_attempt INTEGER, last_success INTEGER,
    last_result TEXT, forecast_due INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
    UNIQUE(connection_id, tenant, external_id)
  );
  CREATE TABLE IF NOT EXISTS occupancy_observations (
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE,
    poll_slot INTEGER NOT NULL, sampled_at INTEGER NOT NULL,
    hour_start INTEGER NOT NULL, hour_end INTEGER NOT NULL,
    percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
    PRIMARY KEY(studio_id, poll_slot)
  );
  CREATE INDEX IF NOT EXISTS occupancy_observations_hour ON occupancy_observations(studio_id, hour_start);
  CREATE TABLE IF NOT EXISTS occupancy_provider_forecasts (
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE,
    issued_hour INTEGER NOT NULL, issued_at INTEGER NOT NULL, target_start INTEGER NOT NULL,
    percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
    PRIMARY KEY(studio_id, issued_hour, target_start)
  );
  CREATE INDEX IF NOT EXISTS occupancy_provider_forecasts_target
    ON occupancy_provider_forecasts(studio_id, target_start, issued_at);
  CREATE TABLE IF NOT EXISTS occupancy_model_forecasts (
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE,
    poll_slot INTEGER NOT NULL, issued_at INTEGER NOT NULL, target_start INTEGER NOT NULL,
    model_version TEXT NOT NULL,
    percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
    PRIMARY KEY(studio_id, poll_slot, target_start)
  );
  CREATE INDEX IF NOT EXISTS occupancy_model_forecasts_target
    ON occupancy_model_forecasts(studio_id, target_start, issued_at);
  CREATE TABLE IF NOT EXISTS occupancy_preferences (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS occupancy_bedtimes (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    bedtime TEXT NOT NULL
  );
`);

const connectionColumns = db.pragma("table_info(occupancy_connections)") as { name: string }[];
if (!connectionColumns.some(column => column.name === "credential_secret")) {
  db.exec("ALTER TABLE occupancy_connections ADD COLUMN credential_secret TEXT");
}

export interface Studio extends StudioIdentity {
  id: number; name: string; enabled: number; shared: number; next_run: number;
  last_attempt: number | null; last_success: number | null; last_result: string | null;
  forecast_due: number; failures: number;
}

export interface Connection {
  credential_secret: string | null;
  session_secret: string | null; state: string; last_success: number | null; retry_at: number;
}

export function connection() {
  return db.prepare<[], Connection>("SELECT * FROM occupancy_connections WHERE id='mysports'").get()!;
}

export function studios() {
  return db.prepare<[], Studio>("SELECT * FROM occupancy_studios ORDER BY name,id").all();
}

export function claimStudio(now: number) {
  return db.transaction(() => {
    const studio = db.prepare<[number], Studio>(`
      SELECT * FROM occupancy_studios WHERE enabled=1 AND next_run<=?
      ORDER BY next_run,id LIMIT 1
    `).get(now);
    if (studio) db.prepare("UPDATE occupancy_studios SET last_attempt=?,next_run=? WHERE id=?")
      .run(now, now + 2 * pollInterval, studio.id);
    return studio;
  }).immediate();
}

export function saveObservation(studio: Studio, now: number, current: Hour | null) {
  db.transaction(() => {
    if (current) {
      const pollSlot = Math.floor(now / pollInterval) * pollInterval;
      const inserted = db.prepare(`
        INSERT OR IGNORE INTO occupancy_observations VALUES (?,?,?,?,?,?)
      `).run(studio.id, pollSlot, now, current.start, current.end, current.percentage);
      if (inserted.changes) saveModelForecasts(studio, now, pollSlot, current);
    }
    db.prepare(`
      UPDATE occupancy_studios SET last_success=?,last_result=?,failures=0,next_run=?
      WHERE id=? AND enabled=1
    `).run(now, current ? "valid" : "missing", (Math.floor(now / pollInterval) + 1) * pollInterval, studio.id);
  }).immediate();
}

export function saveForecast(studio: Studio, issued: number, rows: Forecast[]) {
  db.transaction(() => {
    const insert = db.prepare("INSERT OR IGNORE INTO occupancy_provider_forecasts VALUES (?,?,?,?,?)");
    for (const row of rows) {
      if (row.start <= issued) continue;
      // Keep hourly snapshots near the target and one forecast per day for distant hours.
      const interval = row.start - issued > 36 * hour ? 24 * hour : hour;
      insert.run(studio.id, Math.floor(issued / interval) * interval, issued, row.start, row.percentage);
    }
    db.prepare("UPDATE occupancy_studios SET forecast_due=? WHERE id=?")
      .run((Math.floor(issued / hour) + 1) * hour, studio.id);
  }).immediate();
}

function observations(id: number, since: number, now: number) {
  return db.prepare<[number, number, number], HourlyObservation>(`
    SELECT hour_start AS start,MAX(hour_end) AS end,MAX(sampled_at) AS lastSampledAt,
      AVG(percentage) AS percentage,COUNT(*) AS samples FROM occupancy_observations
    WHERE studio_id=? AND hour_start>=? AND sampled_at<=? GROUP BY hour_start ORDER BY hour_start
  `).all(id, since, now);
}

type ArchivedModelForecast = { issuedAt: number; targetStart: number; modelVersion: string; percentage: number };

function saveModelForecasts(studio: Studio, issuedAt: number, pollSlot: number, current: Hour) {
  const profile = historicalProfile(observations(studio.id, issuedAt - profileHistory - hour, issuedAt), studio.time_zone);
  const live: LiveReading = { percentage: current.percentage, sampledAt: issuedAt,
    hourStart: current.start, hourEnd: current.end };
  const insert = db.prepare(`
    INSERT OR IGNORE INTO occupancy_model_forecasts
      (studio_id,poll_slot,issued_at,target_start,model_version,percentage) VALUES (?,?,?,?,?,?)
  `);
  let target = nextLocalHour(issuedAt, studio.time_zone);
  for (let i = 0; i < snapshotHorizonHours; i++, target = nextLocalHour(target, studio.time_zone)) {
    const percentage = forecastAt(profile, target, issuedAt, live);
    if (percentage !== null) insert.run(studio.id, pollSlot, issuedAt, target, occupancyModelVersion, percentage);
  }
}

const latestModelForecastSql = `
  SELECT issued_at AS issuedAt,target_start AS targetStart,model_version AS modelVersion,percentage
  FROM occupancy_model_forecasts
  WHERE studio_id=? AND target_start=? AND issued_at<=? AND issued_at>=?
  ORDER BY issued_at DESC LIMIT 1
`;

export function modelForecastSnapshots(studioId: number, firstTarget: number, lastTarget: number, now: number) {
  return db.prepare<[number, number, number, number], ArchivedModelForecast>(`
    SELECT issued_at AS issuedAt,target_start AS targetStart,model_version AS modelVersion,percentage
    FROM occupancy_model_forecasts
    WHERE studio_id=? AND target_start BETWEEN ? AND ? AND issued_at<=?
    ORDER BY target_start,issued_at
  `).all(studioId, firstTarget, lastTarget, now);
}

export function occupancyRawExport(studioId: number, firstTarget: number, lastTarget: number, now: number) {
  const observations = db.prepare(`
    SELECT sampled_at AS sampledAt,hour_start AS targetStart,percentage
    FROM occupancy_observations WHERE studio_id=? AND hour_start BETWEEN ? AND ? AND sampled_at<=?
    ORDER BY sampled_at
  `).all(studioId, firstTarget, lastTarget, now);
  const providerForecasts = db.prepare(`
    SELECT issued_at AS issuedAt,target_start AS targetStart,percentage
    FROM occupancy_provider_forecasts WHERE studio_id=? AND target_start BETWEEN ? AND ? AND issued_at<=?
    ORDER BY target_start,issued_at
  `).all(studioId, firstTarget, lastTarget, now);
  return { observations, providerForecasts };
}

const latestForecastSql = `
  SELECT percentage FROM occupancy_provider_forecasts
  WHERE studio_id=? AND target_start=? AND issued_at<=? ORDER BY issued_at DESC LIMIT 1
`;
const latestReadingSql = `
  SELECT percentage,sampled_at AS sampledAt,hour_start AS hourStart,hour_end AS hourEnd
  FROM occupancy_observations WHERE studio_id=? AND poll_slot<=? AND sampled_at<=?
  ORDER BY poll_slot DESC LIMIT 1
`;

export function needsProviderForecast(studio: Studio, now: number) {
  return !hasWeekOfCoverage(observations(studio.id, now - profileHistory, now), now, studio.time_zone);
}

const accuracyCache = new Map<number, {
  hourStart: number; zone: string; scores: ReturnType<typeof evaluateForecasts>;
}>();
function forecastAccuracy(studio: Studio, history: HourlyObservation[], now: number,
  hourStart: number, profile: ReturnType<typeof historicalProfile>) {
  const cached = accuracyCache.get(studio.id);
  if (cached?.hourStart === hourStart && cached.zone === studio.time_zone) return cached.scores;
  const provider = db.prepare<[number, number, number], { percentage: number }>(latestForecastSql);
  const reading = db.prepare<[number, number, number], LiveReading>(latestReadingSql);
  const scores = evaluateForecasts(history, profile, now,
    issuedAt => reading.get(studio.id, Math.floor(issuedAt / pollInterval) * pollInterval, issuedAt) ?? null,
    (target, issuedAt) => provider.get(studio.id, target, issuedAt)?.percentage ?? null);
  if (accuracyCache.size >= 32) accuracyCache.clear();
  accuracyCache.set(studio.id, { hourStart, zone: studio.time_zone, scores });
  return scores;
}

export function saveBedtime(userId: string, bedtime: string | null) {
  if (bedtime === null) db.prepare("DELETE FROM occupancy_bedtimes WHERE user_id=?").run(userId);
  else db.prepare("INSERT INTO occupancy_bedtimes (user_id,bedtime) VALUES (?,?) " +
    "ON CONFLICT(user_id) DO UPDATE SET bedtime=excluded.bedtime").run(userId, bedtime);
}

// A UTC window padded on both sides covers all local dates, including repeated DST hours.
export function occupancyRange(studioId: number, admin: boolean, from: string, to: string, leadMinutes: number, now: number) {
  const studio = studios().find(row => row.id === studioId && row.enabled && (admin || row.shared));
  if (!studio) return null;
  const zone = studio.time_zone;
  const windowStart = Date.parse(from) - 24 * hour;
  const windowEnd = Date.parse(to) + 48 * hour;
  const history = observations(studio.id, windowStart - profileHistory, Math.min(now, windowEnd));
  const profile = historicalProfile(history, zone);
  const actuals = new Map(history.map(row => [row.start, row]));
  const reading = db.prepare<[number, number, number], LiveReading>(latestReadingSql);
  const provider = db.prepare<[number, number, number], { percentage: number }>(latestForecastSql);
  const slots = [];
  const archivedForecasts = [];
  const archivedErrors = new Map<string, number[]>();
  const archivedModel = db.prepare<[number, number, number, number], ArchivedModelForecast>(latestModelForecastSql);
  for (let start = nextLocalHour(windowStart, zone); start < windowEnd; start = nextLocalHour(start, zone)) {
    const date = localHour(start, zone).date;
    if (date < from || date > to) continue;
    const actual = actuals.get(start);
    const issuedAt = forecastCutoff(start, leadMinutes);
    // History shows reconstructed predictions only for elapsed hours.
    const live = start <= now ? reading.get(studioId, Math.floor(issuedAt / pollInterval) * pollInterval, issuedAt) ?? null : null;
    const model = start <= now ? forecastAt(profile, start, issuedAt, live) : null;
    const archived = start <= now ? provider.get(studioId, start, issuedAt)?.percentage ?? null : null;
    const error = actual && model !== null && complete(actual, now) ? model - actual.percentage : null;
    slots.push({ start, recorded: actual?.percentage ?? null, samples: actual?.samples ?? 0, model, provider: archived, error });
    const snapshot = start <= now
      ? archivedModel.get(studioId, start, issuedAt, issuedAt - snapshotMaxAge) : undefined;
    if (snapshot) {
      const error = actual && complete(actual, now) ? snapshot.percentage - actual.percentage : null;
      archivedForecasts.push({ ...snapshot, error });
      if (error !== null) {
        const errors = archivedErrors.get(snapshot.modelVersion) ?? [];
        errors.push(error);
        archivedErrors.set(snapshot.modelVersion, errors);
      }
    }
  }
  const archivedScores = [...archivedErrors].map(([modelVersion, errors]) => ({ modelVersion, score: metrics(errors) }));
  return { studio: { id: studio.id, name: studio.name, timeZone: zone }, slots, archivedForecasts, archivedScores };
}

export function occupancyHistory(studioId: number, admin: boolean, date: string, leadMinutes: number, now = Date.now()) {
  const result = occupancyRange(studioId, admin, date, date, leadMinutes, now);
  if (!result) return null;
  const zone = result.studio.timeZone;
  const earliest = db.prepare<[number], { start: number | null }>(
    "SELECT MIN(hour_start) AS start FROM occupancy_observations WHERE studio_id=?",
  ).get(studioId)?.start;
  const errors = result.slots.flatMap(slot => slot.error === null ? [] : [slot.error]);
  return { date, firstDate: earliest == null ? null : localHour(earliest, zone).date,
    today: localHour(now, zone).date, slots: result.slots, score: metrics(errors),
    archivedForecasts: result.archivedForecasts, archivedScores: result.archivedScores };
}

export function overview(userId: string, admin: boolean, now = Date.now(), requestedStudio?: number) {
  const allowed = studios().filter(studio => studio.enabled && (admin || studio.shared));
  const choices = allowed.map(studio => ({ id: studio.id, name: studio.name, timeZone: studio.time_zone }));
  const preferred = db.prepare<[string], { studio_id: number }>(
    "SELECT studio_id FROM occupancy_preferences WHERE user_id=?",
  ).get(userId);
  const studio = allowed.find(item => item.id === (requestedStudio ?? preferred?.studio_id));
  const bedtime = db.prepare<[string], { bedtime: string }>(
    "SELECT bedtime FROM occupancy_bedtimes WHERE user_id=?").get(userId)?.bedtime ?? null;
  if (!studio) return { studios: choices, studio: null, bedtime };
  const latest = db.prepare<[number, number, number], LiveReading>(latestReadingSql)
    .get(studio.id, Math.floor(now / pollInterval) * pollInterval, now) ?? null;
  const live = studio.last_result === "valid" ? freshReading(latest, now) : null;
  const state = studio.last_result === "missing" || !latest ? "missing" : live ? "valid" : "stale";
  const local = localHour(now, studio.time_zone);
  const history = observations(studio.id, now - profileHistory - accuracyHistory, now);
  const profile = historicalProfile(history, studio.time_zone);
  const observed = history.filter(row => localHour(row.start, studio.time_zone).date === local.date)
    .map(({ start, percentage, samples }) => ({ start, percentage, samples }));
  const provider = hasWeekOfCoverage(history, now, studio.time_zone) ? null :
    db.prepare<[number, number, number], { percentage: number }>(latestForecastSql);
  const start = live?.hourStart ?? Math.floor(now / 60_000) * 60_000 - local.minute * 60_000;
  const forecasts = [];
  const upcoming = [];
  for (let target = nextLocalHour(now, studio.time_zone);; target = nextLocalHour(target, studio.time_zone)) {
    const today = localHour(target, studio.time_zone).date === local.date;
    const soon = target <= now + recommendationHorizon;
    if (!today && !soon) break;
    const baseline = forecastAt(profile, target, now, live);
    const prediction = { start: target, baseline,
      provider: baseline === null ? provider?.get(studio.id, target, now)?.percentage ?? null : null };
    if (today) forecasts.push(prediction);
    if (soon) upcoming.push(prediction);
  }
  const recommendation = recommendTraining(upcoming, live?.percentage ?? null,
    now, bedtime, studio.time_zone);
  return { studios: choices, studio: { id: studio.id, name: studio.name, timeZone: studio.time_zone },
    state, latest: latest ?? null, lastSuccessfulSync: studio.last_success, observed, forecasts, bedtime, recommendation,
    accuracy: forecastAccuracy(studio, history, now, start, profile) };
}
