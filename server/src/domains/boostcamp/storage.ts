import { createHash } from "node:crypto";
import path from "node:path";
import { dataDir } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { connection, type Connection } from "../integrations/connection-store.js";

export const legacySource = "41ec198e-f614-81ac-b748-000b55d149bb";
export const intervalMs = (minutes: number) => minutes * 60_000;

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
