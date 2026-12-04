import { db } from "../../shared/database.js";
import { localHour, type Forecast, type Hour, type StudioIdentity } from "./mysports.js";
import { recommendTrainingWindow, type TrainingBlock } from "./recommendations.js";

export const pollInterval = 5 * 60_000;
const hour = 60 * 60_000;
const week = 7 * 24 * hour;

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
  CREATE TABLE IF NOT EXISTS occupancy_preferences (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    studio_id INTEGER NOT NULL REFERENCES occupancy_studios(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS occupancy_training_blocks (
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    blocks TEXT NOT NULL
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
    if (current) db.prepare(`
      INSERT OR IGNORE INTO occupancy_observations VALUES (?,?,?,?,?,?)
    `).run(studio.id, Math.floor(now / pollInterval) * pollInterval, now,
      current.start, current.end, current.percentage);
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

type Summary = { start: number; percentage: number; samples: number };

function observations(id: number, since: number, until: number) {
  return db.prepare<[number, number, number], Summary>(`
    SELECT hour_start AS start,AVG(percentage) AS percentage,COUNT(*) AS samples FROM occupancy_observations
    WHERE studio_id=? AND hour_start>=? AND hour_start<? GROUP BY hour_start ORDER BY hour_start
  `).all(id, since, until);
}

function baselineFor(history: Summary[], zone: string) {
  const index = new Map<string, (Summary & { date: string })[]>();
  for (const row of history) {
    const local = localHour(row.start, zone);
    const key = `${local.weekday}-${local.hour}`;
    const group = index.get(key) ?? [];
    group.push({ ...row, date: local.date });
    index.set(key, group);
  }
  return (target: number) => {
    const local = localHour(target, zone);
    const group = index.get(`${local.weekday}-${local.hour}`) ?? [];
    const earlier = group.filter(row => row.date < local.date && row.start >= target - 12 * week);
    return earlier.length >= 2
      ? earlier.reduce((sum, row) => sum + row.percentage, 0) / earlier.length : null;
  };
}

const latestForecastSql = `
  SELECT percentage FROM occupancy_provider_forecasts
  WHERE studio_id=? AND target_start=? AND issued_at<? ORDER BY issued_at DESC LIMIT 1
`;

function forecastAccuracy(studio: Studio, history: Summary[], now: number, baseline: ReturnType<typeof baselineFor>) {
  const provider = db.prepare<[number, number, number], { percentage: number }>(latestForecastSql);
  const ownErrors: number[] = [];
  const providerErrors: number[] = [];
  for (const actual of history) {
    if (actual.start + hour > now || actual.start < now - 8 * week) continue;
    const expected = baseline(actual.start);
    const official = provider.get(studio.id, actual.start, actual.start)?.percentage;
    if (expected !== null && official !== undefined) {
      ownErrors.push(expected - actual.percentage);
      providerErrors.push(official - actual.percentage);
    }
  }
  if (!ownErrors.length) return null;
  function metrics(errors: number[]) {
    return { mae: errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length,
      rmse: Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length),
      bias: errors.reduce((sum, error) => sum + error, 0) / errors.length };
  }
  return { hours: ownErrors.length, baseline: metrics(ownErrors), provider: metrics(providerErrors) };
}

export function saveTrainingBlocks(userId: string, blocks: TrainingBlock[]) {
  db.prepare(`INSERT INTO occupancy_training_blocks (user_id,blocks) VALUES (?,?)
    ON CONFLICT(user_id) DO UPDATE SET blocks=excluded.blocks`).run(userId, JSON.stringify(blocks));
}

export function overview(userId: string, admin: boolean, now = Date.now()) {
  const allowed = studios().filter(studio => studio.enabled && (admin || studio.shared));
  const choices = allowed.map(studio => ({ id: studio.id, name: studio.name, timeZone: studio.time_zone }));
  const preferred = db.prepare<[string], { studio_id: number }>(
    "SELECT studio_id FROM occupancy_preferences WHERE user_id=?",
  ).get(userId);
  const studio = allowed.find(item => item.id === preferred?.studio_id);
  const record = db.prepare<[string], { blocks: string }>(
    "SELECT blocks FROM occupancy_training_blocks WHERE user_id=?",
  ).get(userId);
  const trainingBlocks: TrainingBlock[] = record ? JSON.parse(record.blocks) as TrainingBlock[] : [];
  if (!studio) return { studios: choices, studio: null, trainingBlocks };
  const latest = db.prepare<[number], {
    percentage: number; sampledAt: number; hourEnd: number;
  }>(`SELECT percentage,sampled_at AS sampledAt,hour_end AS hourEnd FROM occupancy_observations
    WHERE studio_id=? ORDER BY poll_slot DESC LIMIT 1`).get(studio.id);
  const state = studio.last_result === "missing" || !latest ? "missing" :
    studio.last_result === "valid" && latest.hourEnd > now && now - latest.sampledAt < 2 * pollInterval
      ? "valid" : "stale";
  const day = localHour(now, studio.time_zone).date;
  const history = observations(studio.id, now - 20 * week, now + hour);
  const baseline = baselineFor(history, studio.time_zone);
  const observed = history.filter(row => localHour(row.start, studio.time_zone).date === day);
  const official = db.prepare<[number, number, number], { percentage: number }>(latestForecastSql);
  const anchor = latest ? latest.hourEnd - hour : Math.floor(now / hour) * hour;
  const start = anchor + Math.max(0, Math.floor((now - anchor) / hour)) * hour;
  const forecasts = [];
  const upcoming = [];
  for (let target = start + hour; target <= now + week; target += hour) {
    const today = localHour(target, studio.time_zone).date === day;
    if (!today && !trainingBlocks.length) break;
    const prediction = { start: target, baseline: baseline(target),
      provider: official.get(studio.id, target, Math.min(now + 1, target))?.percentage ?? null };
    if (today) forecasts.push(prediction);
    if (trainingBlocks.length) upcoming.push(prediction);
  }
  const recommendedWindow = trainingBlocks.length ? recommendTrainingWindow(upcoming, trainingBlocks, studio.time_zone) : null;
  return { studios: choices, studio: { id: studio.id, name: studio.name, timeZone: studio.time_zone },
    state, latest: latest ?? null, lastSuccessfulSync: studio.last_success, observed, forecasts, trainingBlocks, recommendedWindow,
    accuracy: forecastAccuracy(studio, history, now, baseline) };
}
