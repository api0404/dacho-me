import { randomUUID } from "node:crypto";
import { recordsChanged } from "../../shared/record-events.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { requireAnyModule } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { sourcesFor, validateSources } from "../nutrition/settings.js";
import { Notion } from "../integrations/notion/client.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { McpToolError } from "../integrations/tool-contract.js";
import { connection, ensureConnection, minimumIntervalMinutes, seal, unseal, type Connection } from "../integrations/connection-store.js";
import { notionTokenFor, sealNotionToken, unsealNotionToken } from "../integrations/notion/connection.js";
import { intervalMs, legacySource, recordFailedSync, recordSuccessfulSync, schedule, rememberStateDirectory, syncActivity, type SyncTrigger } from "./storage.js";
import { worker } from "./worker.js";

const changing = new Set<string>();
let running: { userId: string; runId: string; task: Promise<void> } | undefined;
db.exec(`CREATE TABLE IF NOT EXISTS boostcamp_runs (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL, finished_at INTEGER, result TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS boostcamp_runs_user ON boostcamp_runs(user_id, started_at DESC)`);
const finishRun = (runId: string, result: object | null, error: string | null) =>
  db.prepare("UPDATE boostcamp_runs SET finished_at=?,result=?,error=? WHERE id=?")
    .run(Date.now(), result && JSON.stringify(result), error, runId);
const messages: Record<string, string> = {
  http_401: "Your Notion token was rejected. Reconnect Notion.",
  http_403: "Allow the Notion integration to read and write your training log.",
  http_404: "Share the Notion database with your integration and check the data source ID.",
  notion_schema: "This data source does not have the required training-log properties.",
  reauth: "Reconnect Boostcamp in Account settings.",
  needs_review: "The sync could not safely verify previous Notion writes.",
  duration_history: "Boostcamp did not return complete workout timing. Previous Notion records have been kept.",
  upstream: "Boostcamp or Notion did not return the expected response.",
  worker: "The sync worker did not finish. Try again later.",
};
const errorMessage = (code?: string) => messages[code || ""] || "The remote service is temporarily unavailable.";
const timestamp = (value?: number | null) => value == null ? null : new Date(value).toISOString();

function status(userId: string) {
  const row = connection(userId);
  return {
    notionConnected: !!row?.notion_secret,
    boostcampConnected: !!row?.boostcamp_secret,
    dataSource: row?.notion_source || null,
    running: running?.userId === userId,
    lastAttempt: timestamp(row?.last_attempt),
    lastSuccess: timestamp(row?.last_success),
    latestWorkoutFinishedAt: timestamp(row?.latest_workout_finished_at),
    intervalMinutes: row?.interval_minutes ?? minimumIntervalMinutes,
    nextRun: timestamp(row?.next_run),
    error: row?.last_error || null,
    result: row?.summary ? JSON.parse(row.summary) : null,
    ...syncActivity(row),
  };
}

const origin = (request: FastifyRequest) => {
  if (!["https://dacho.me", "https://app.dacho.me"].includes(request.headers.origin || "")) throw new HttpError(403, "Invalid request origin.");
};
const uuid = (value: unknown) => {
  if (typeof value !== "string" || !/^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(value.trim())) {
    throw new HttpError(400, "Enter a Notion data source ID.");
  }
  const compact = value.trim().toLowerCase().replaceAll("-", "");
  return [compact.slice(0, 8), compact.slice(8, 12), compact.slice(12, 16), compact.slice(16, 20), compact.slice(20)].join("-");
};

export async function changeBoostcampConnection(userId: string, action: () => Promise<void>) {
  if (changing.has(userId) || running?.userId === userId) throw new HttpError(409, "This connection is busy.");
  if (changing.size >= 4) throw new HttpError(429, "Too many connection requests. Try again shortly.");
  changing.add(userId);
  try { await action(); return status(userId); }
  finally { changing.delete(userId); }
}

export function boostcampStatus(user: string) {
  const { dataSource, ...details } = status(user);
  return { ...details, configured: !!dataSource, runId: running?.userId === user ? running.runId : null };
}

export function boostcampRun(user: string, runId?: string) {
  const row = db.prepare<unknown[], { id: string; started_at: number; finished_at: number | null; result: string | null; error: string | null }>(
    `SELECT id,started_at,finished_at,result,error FROM boostcamp_runs WHERE user_id=? ${runId ? "AND id=?" : ""} ORDER BY started_at DESC LIMIT 1`,
  ).get(...(runId ? [user, runId] : [user]));
  if (!row) {
    if (runId) throw new HttpError(404, "Boostcamp run not found.");
    return { run: null, ...boostcampStatus(user) };
  }
  const inProgress = running?.runId === row.id;
  return { runId: row.id, startedAt: timestamp(row.started_at), finishedAt: timestamp(row.finished_at),
    state: inProgress ? "running" : !row.finished_at ? "interrupted" : row.error ? "failed" : "succeeded",
    error: row.error ?? (!inProgress && !row.finished_at ? "The import worker stopped before confirming the result." : null),
    result: row.result ? JSON.parse(row.result) : null };
}

export function startBoostcampRun(userId: string, reuse: boolean) {
  if (reuse && running?.userId === userId) return { runId: running.runId, state: "running", reused: true };
  if (running || changing.has(userId))
    throw new McpToolError(409, "A sync is already running. Try again shortly.", "sync_busy", { retryAfterSeconds: 5 });
  const row = connection(userId);
  if (!row?.notion_secret || !row.notion_source || !row.boostcamp_secret)
    throw new McpToolError(409, "Connect the training log and Boostcamp in Account settings.", "sync_not_configured");
  const wait = Math.ceil(((row.last_attempt || 0) + 30_000 - Date.now()) / 1000);
  if (wait > 0) throw new McpToolError(429, "Wait 30 seconds before starting another sync.", "sync_cooldown", { retryAfterSeconds: wait });
  return { runId: launch(row, "manual"), state: "running", reused: false };
}

function launch(row: Connection, trigger: SyncTrigger) {
  const userId = row.user_id;
  const started = Date.now(), runId = randomUUID();
  db.prepare("INSERT INTO boostcamp_runs (id,user_id,started_at) VALUES (?,?,?)").run(runId, userId, started);
  db.prepare("UPDATE boostcamp_connections SET last_attempt=?, next_run=?, last_error=NULL WHERE user_id=?")
    .run(started, started + intervalMs(row.interval_minutes), userId);
  const task = (async () => {
    try {
      const dataSource = row.notion_source!;
      const response = await worker({
        operation: "sync",
        dataSource,
        stateDirectory: rememberStateDirectory(userId, dataSource),
        notionToken: unsealNotionToken(userId, row.notion_secret!),
        refreshToken: unseal(userId, "boostcamp", row.boostcamp_secret!),
        cutoff: row.cutoff,
      }, 12 * 60 * 1000);
      const updated = response.refreshToken ? seal(userId, "boostcamp", response.refreshToken) : row.boostcamp_secret;
      if (!response.ok || !response.metrics) {
        recordFailedSync(userId, updated, errorMessage(response.code), trigger);
        finishRun(runId, null, errorMessage(response.code));
        return;
      }
      const { workouts, create, update, unchanged, attention, review, review_count,
        latest_workout_finished_at, recent_workouts } = response.metrics;
      recordSuccessfulSync(userId, updated, { workouts, create, update, unchanged, attention, review, reviewCount: review_count },
        latest_workout_finished_at, trigger, recent_workouts);
      finishRun(runId, { workouts, createdSets: create, updatedSets: update, unchangedSets: unchanged, attention,
        reviewCount: review_count ?? 0, createdSessionIds: response.metrics.created_session_ids ?? null,
        changedSessionIds: response.metrics.changed_session_ids ?? null,
        latestVerifiedSessionId: response.metrics.latest_verified_session_id ?? null }, null);
      recordsChanged(userId);
    } catch {
      recordFailedSync(userId, row.boostcamp_secret, messages.worker, trigger);
      finishRun(runId, null, messages.worker);
    }
  })();
  running = { userId, runId, task };
  void task.finally(() => { running = undefined; }).catch(() => undefined);
  return runId;
}

export function startBoostcampScheduler() {
  const timer = setInterval(() => {
    if (running) return;
    const rows = db.prepare<[number], Connection>(
      "SELECT * FROM boostcamp_connections WHERE next_run<=? AND notion_secret IS NOT NULL AND boostcamp_secret IS NOT NULL ORDER BY next_run",
    ).all(Date.now());
    const next = rows.find(row => !changing.has(row.user_id) && modulesFor(row.user_id).boostcamp);
    if (next) launch(next, "scheduled");
  }, 30_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running?.task;
  };
}

export async function attachTrainingLog(userId: string, source: string, token?: string) {
  if (source === legacySource && connection(userId)?.notion_source !== legacySource)
    throw new HttpError(409, "This training log belongs to the existing server sync.");
  const taken = db.prepare("SELECT 1 FROM boostcamp_connections WHERE notion_source=? AND user_id<>?").get(source, userId);
  if (taken) throw new HttpError(409, "This Notion data source already has a sync connection.");
  const notionToken = token?.trim() ?? notionTokenFor(userId);
  if (!notionToken) throw new HttpError(409, "Connect Notion in Account settings first.");
  const nutritionSources = token && modulesFor(userId).nutrition ? sourcesFor(userId) : null;
  if (nutritionSources) await validateSources(new Notion(notionToken), nutritionSources);
  const outcome = await worker({ operation: "validate", dataSource: source, notionToken }, 65_000);
  if (!outcome.ok) throw new HttpError(422, errorMessage(outcome.code));
  ensureConnection(userId);
  try {
    db.prepare(`UPDATE boostcamp_connections SET notion_source=?, notion_secret=?, last_error=NULL,
      last_success=CASE WHEN notion_source=? THEN last_success ELSE NULL END,
      latest_workout_finished_at=CASE WHEN notion_source=? THEN latest_workout_finished_at ELSE NULL END,
      summary=CASE WHEN notion_source=? THEN summary ELSE NULL END,
      activity=CASE WHEN notion_source=? THEN activity ELSE NULL END WHERE user_id=?`)
      .run(source, sealNotionToken(userId, notionToken), source, source, source, source, userId);
  } catch (error) {
    if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE")
      throw new HttpError(409, "This Notion data source already has a sync connection.");
    throw error;
  }
  schedule(userId);
}

export async function registerBoostcampRoutes(app: FastifyInstance) {
  await app.register(rateLimit, { global: false, keyGenerator: request => request.principal?.id || request.ip });
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireAnyModule("boostcamp")(request);
    if (request.method !== "GET") origin(request);
  });
  const rate = { config: { rateLimit: { max: 8, timeWindow: "1 minute" } } };
  app.get("/boostcamp/status", async request => status(request.principal!.id));

  app.put<{ Body: { intervalMinutes?: number } }>("/boostcamp/schedule", rate, async request => {
    const userId = request.principal!.id;
    const minutes = request.body?.intervalMinutes;
    if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < minimumIntervalMinutes ||
        !Number.isFinite(new Date(Date.now() + intervalMs(minutes)).getTime()))
      throw new HttpError(400, `Enter a whole number of minutes, at least ${minimumIntervalMinutes}.`);
    return changeBoostcampConnection(userId, async () => {
      db.transaction(() => {
        ensureConnection(userId);
        db.prepare("UPDATE boostcamp_connections SET interval_minutes=? WHERE user_id=?").run(minutes, userId);
        schedule(userId);
      })();
    });
  });

  app.put<{ Body: { token?: string; dataSource?: string } }>("/boostcamp/notion", rate, async request => {
    const userId = request.principal!.id, source = uuid(request.body?.dataSource);
    const token = request.body?.token;
    if (token !== undefined && (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,256}$/.test(token.trim())))
      throw new HttpError(400, "Enter a valid Notion integration token.");
    return changeBoostcampConnection(userId, () => attachTrainingLog(userId, source, token));
  });

  app.put<{ Body: { email?: string; password?: string } }>("/boostcamp/connection", rate, async request => {
    const userId = request.principal!.id;
    const email = request.body?.email, password = request.body?.password;
    if (typeof email !== "string" || email.length > 254 || !email.includes("@") ||
        typeof password !== "string" || !password || password.length > 1024)
      throw new HttpError(400, "Enter your Boostcamp email and password.");
    return changeBoostcampConnection(userId, async () => {
      const outcome = await worker({ operation: "connect", email: email.trim(), password }, 35_000);
      if (!outcome.ok || !outcome.refreshToken) throw new HttpError(422, "Boostcamp sign-in failed. Check your email and password.");
      ensureConnection(userId);
      db.prepare(`UPDATE boostcamp_connections SET boostcamp_secret=?, last_error=NULL,
        latest_workout_finished_at=NULL, last_success=NULL, summary=NULL, activity=NULL WHERE user_id=?`)
        .run(seal(userId, "boostcamp", outcome.refreshToken), userId);
      schedule(userId);
    });
  });

  app.delete("/boostcamp/connection", rate, async request => {
    const userId = request.principal!.id;
    return changeBoostcampConnection(userId, async () => {
      db.prepare(`UPDATE boostcamp_connections SET boostcamp_secret=NULL,
        next_run=NULL, last_error=NULL, latest_workout_finished_at=NULL,
        last_success=NULL, summary=NULL, activity=NULL WHERE user_id=?`).run(userId);
    });
  });

  app.post("/boostcamp/sync", rate, async (request, reply) => {
    const userId = request.principal!.id;
    startBoostcampRun(userId, false);
    return reply.code(202).send(status(userId));
  });
}
