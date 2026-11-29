import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { authSecret, dataDir } from "../../shared/config.js";
import { db } from "../../shared/database.js";

export const legacySource = "41ec198e-f614-81ac-b748-000b55d149bb";
export const minimumIntervalMinutes = 20;
export const intervalMs = (minutes: number) => minutes * 60_000;
const key = createHmac("sha256", authSecret).update("dacho:boostcamp:credentials:v1").digest();

db.exec(`CREATE TABLE IF NOT EXISTS boostcamp_connections (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  notion_source TEXT UNIQUE,
  notion_secret TEXT,
  boostcamp_secret TEXT,
  cutoff TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL DEFAULT ${minimumIntervalMinutes}
    CHECK (typeof(interval_minutes) = 'integer' AND interval_minutes >= ${minimumIntervalMinutes}),
  next_run INTEGER,
  last_attempt INTEGER,
  last_success INTEGER,
  latest_workout_finished_at INTEGER,
  last_error TEXT,
  summary TEXT,
  activity TEXT
)`);
const columns = db.pragma("table_info(boostcamp_connections)") as { name: string }[];
if (!columns.some(column => column.name === "interval_minutes")) {
  db.exec(`ALTER TABLE boostcamp_connections ADD COLUMN interval_minutes INTEGER NOT NULL DEFAULT ${minimumIntervalMinutes}
    CHECK (typeof(interval_minutes) = 'integer' AND interval_minutes >= ${minimumIntervalMinutes})`);
}
if (!columns.some(column => column.name === "latest_workout_finished_at")) {
  db.exec("ALTER TABLE boostcamp_connections ADD COLUMN latest_workout_finished_at INTEGER");
}

if (!columns.some(column => column.name === "activity")) {
  db.exec("ALTER TABLE boostcamp_connections ADD COLUMN activity TEXT");
}

export interface RecentWorkout {
  id: string;
  title: string;
  startedAt: string;
  sets: number;
}

export interface ReviewItem {
  code: string;
  workout?: string;
  date?: string;
  exercise?: string;
  number?: number;
  page?: string;
}

export type SyncTrigger = "manual" | "scheduled";
interface SyncRun {
  finishedAt: string;
  trigger: SyncTrigger;
  outcome: "success" | "review" | "failed";
  review?: ReviewItem[];
  reviewCount?: number;
}
interface Activity {
  recentWorkouts: RecentWorkout[];
  syncHistory: SyncRun[];
}

export interface Connection {
  user_id: string;
  notion_source: string | null;
  notion_secret: string | null;
  boostcamp_secret: string | null;
  cutoff: string;
  interval_minutes: number;
  next_run: number | null;
  last_attempt: number | null;
  last_success: number | null;
  latest_workout_finished_at: number | null;
  last_error: string | null;
  summary: string | null;
  activity: string | null;
}

export function seal(userId: string, field: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function unseal(userId: string, field: string, value: string) {
  const encrypted = Buffer.from(value, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(0, 12));
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  cipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([cipher.update(encrypted.subarray(28)), cipher.final()]).toString("utf8");
}

db.exec(`CREATE TABLE IF NOT EXISTS boostcamp_local_scopes (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  PRIMARY KEY (user_id, source)
)`);

export function rememberStateDirectory(userId: string, source: string) {
  db.prepare("INSERT OR IGNORE INTO boostcamp_local_scopes (user_id,source) VALUES (?,?)").run(userId, source);
  return stateDirectory(userId, source);
}

export function stateDirectory(userId: string, source: string) {
  const scope = createHash("sha256").update(JSON.stringify([userId, source])).digest("hex");
  return path.join(dataDir, "boostcamp", scope);
}

export function connection(userId: string) {
  return db.prepare<[string], Connection>("SELECT * FROM boostcamp_connections WHERE user_id=?").get(userId);
}

export function ensureConnection(userId: string) {
  const cutoff = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date());
  db.prepare("INSERT OR IGNORE INTO boostcamp_connections (user_id, cutoff) VALUES (?,?)").run(userId, cutoff);
}

export function schedule(userId: string) {
  db.prepare(`UPDATE boostcamp_connections SET next_run=CASE
    WHEN notion_secret IS NOT NULL AND boostcamp_secret IS NOT NULL
    THEN ? + interval_minutes * 60000 ELSE NULL END WHERE user_id=?`)
    .run(Date.now(), userId);
}

export function syncActivity(row?: Connection): Activity {
  return row?.activity ? JSON.parse(row.activity) : { recentWorkouts: [], syncHistory: [] };
}

function recordActivity(
  userId: string, run: SyncRun, verified: RecentWorkout[] = [],
) {
  const { recentWorkouts, syncHistory } = syncActivity(connection(userId));
  const workouts = new Map(recentWorkouts.map(workout => [workout.id, workout]));
  for (const workout of verified) workouts.set(workout.id, workout);
  return JSON.stringify({
    recentWorkouts: [...workouts.values()].sort((a, b) =>
      Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, 5),
    syncHistory: [run, ...syncHistory].slice(0, 6),
  });
}

export function recordFailedSync(userId: string, secret: string | null, error: string, trigger: SyncTrigger) {
  const activity = recordActivity(userId, { finishedAt: new Date().toISOString(), trigger, outcome: "failed" });
  db.prepare("UPDATE boostcamp_connections SET boostcamp_secret=?, last_error=?, activity=? WHERE user_id=?")
    .run(secret, error, activity, userId);
}

export function recordSuccessfulSync(
  userId: string, refreshSecret: string | null, metrics: {
    workouts?: number; create?: number; update?: number; unchanged?: number; attention?: boolean;
    review?: ReviewItem[]; reviewCount?: number;
  }, finishedAt: string | null | undefined,
  trigger: SyncTrigger, verified: RecentWorkout[] = [],
) {
  const checkedAt = Date.now();
  const activity = recordActivity(userId, {
    finishedAt: new Date(checkedAt).toISOString(), trigger, outcome: metrics.attention ? "review" : "success",
    ...(metrics.attention ? { review: metrics.review, reviewCount: metrics.reviewCount } : {}),
  }, verified);
  const summary = JSON.stringify(metrics);
  const result = finishedAt ? Date.parse(finishedAt) : NaN;
  db.prepare(`UPDATE boostcamp_connections SET boostcamp_secret=@refreshSecret,
    last_success=@checkedAt, summary=@summary, activity=@activity,
    latest_workout_finished_at=CASE
      WHEN @finished IS NOT NULL AND (latest_workout_finished_at IS NULL OR @finished > latest_workout_finished_at)
      THEN @finished ELSE latest_workout_finished_at END
    WHERE user_id=@userId`).run({
      userId, refreshSecret, summary, checkedAt, activity,
      finished: Number.isFinite(result) ? result : null,
    });
}
