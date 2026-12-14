import { startPoller } from "../../integrations/runtime/poller.js";
import { claimConnectionRun,fenceRun,finishConnectionRun } from "../../integrations/runtime/runs.js";
import { recordsChanged } from "../../shared/record-events.js";
import { HttpError } from "../../shared/errors.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import {
  inTransaction,
  inSavepoint,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { modulesFor } from "../identity/modules.js";
import { McpToolError } from "../integrations/tool-contract.js";
import { saveWorkouts } from "../training/ingest.js";
import { saveProgram } from "../training/boostcamp-program.js";
import { programAuditSchema, worker } from "./worker.js";

export const minimumIntervalMinutes = 20;
const jobs = new Set<Promise<void>>();
type Trigger = "manual" | "scheduled";
type Connection = {
  user_id: string;
  refresh_secret: string | null;
  cutoff: string;
  interval_minutes: number;
  next_run: Date | null;
  last_attempt: Date | null;
  last_success: Date | null;
  latest_workout_finished_at: Date | null;
  last_error: string | null;
  summary: unknown;
  lease_until: Date | null;
  running_id: string | null;
};
type RunRow = {
  id: string;
  started_at: Date;
  finished_at: Date | null;
  trigger: Trigger | null;
  result: unknown;
  error: string | null;
};
const connectionColumns =
  "user_id,credential_secret AS refresh_secret,configuration->>'cutoff' AS cutoff,coalesce(interval_minutes,20) AS interval_minutes,next_run,last_attempt,last_success,(provider_state->>'latestWorkoutFinishedAt')::timestamptz AS latest_workout_finished_at," +
  "last_error,summary,lease_until,running_id";

export async function status(user: string) {
  const db = postgresConnection();
  const [config, recent, history] = await Promise.all([
    db.query<Connection>(
      `SELECT ${connectionColumns} FROM integrations.connections WHERE user_id=$1 AND provider='boostcamp'`,
      [user],
    ),
    db.query<{ id: string; title: string; started_at: Date; sets: number }>(
      `
      SELECT w.id,w.title,w.started_at,count(s.id)::int AS sets FROM training.sessions w
      JOIN training.sets s ON (s.user_id,s.session_id)=(w.user_id,w.id)
      WHERE w.user_id=$1 AND w.started_at IS NOT NULL GROUP BY w.user_id,w.id ORDER BY w.started_at DESC LIMIT 5
    `,
      [user],
    ),
    db.query<RunRow>(
      "SELECT id,started_at,finished_at,trigger,result,error FROM integrations.sync_runs WHERE user_id=$1 AND provider='boostcamp' AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 6",
      [user],
    ),
  ]);
  const row = config.rows[0];
  return {
    boostcampConnected: !!row?.refresh_secret,
    running: !!row?.lease_until && row.lease_until.getTime() > Date.now(),
    lastAttempt: row?.last_attempt?.toISOString() ?? null,
    lastSuccess: row?.last_success?.toISOString() ?? null,
    latestWorkoutFinishedAt:
      row?.latest_workout_finished_at?.toISOString() ?? null,
    intervalMinutes: row?.interval_minutes ?? minimumIntervalMinutes,
    nextRun: row?.next_run?.toISOString() ?? null,
    error: row?.last_error ?? null,
    result: row?.summary ?? null,
    recentWorkouts: recent.rows.map(({ id, title, started_at, sets }) => ({
      id,
      title,
      startedAt: started_at.toISOString(),
      sets,
    })),
    syncHistory: history.rows.map(({ trigger, finished_at, result, error }) => {
      const review = result as {
        attention?: boolean;
        review?: unknown;
        reviewCount?: number;
      } | null;
      return {
        finishedAt: finished_at!.toISOString(),
        trigger,
        outcome: error ? "failed" : review?.attention ? "review" : "success",
        review: review?.review,
        reviewCount: review?.reviewCount,
      };
    }),
  };
}

export async function boostcampStatus(user: string) {
  const value = await status(user);
  return { ...value, configured: value.boostcampConnected };
}

export async function boostcampRun(user: string, runId?: string) {
  const db = postgresConnection();
  const {
    rows: [row],
  } = await db.query<RunRow & { running: boolean }>(
    `
    SELECT r.id,r.started_at,r.finished_at,r.result,r.error,coalesce(c.running_id=r.id AND c.lease_until>CURRENT_TIMESTAMP,false) AS running
    FROM integrations.sync_runs r LEFT JOIN integrations.connections c ON c.id=r.connection_id
    WHERE r.user_id=$1 AND r.provider='boostcamp' AND ($2::text IS NULL OR r.id=$2) ORDER BY r.started_at DESC LIMIT 1
  `,
    [user, runId ?? null],
  );
  if (!row) {
    if (runId) throw new HttpError(404, "Boostcamp run not found.");
    return { run: null, ...(await boostcampStatus(user)) };
  }
  return {
    runId: row.id,
    startedAt: row.started_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    state: row.running
      ? "running"
      : !row.finished_at
        ? "interrupted"
        : row.error
          ? "failed"
          : "succeeded",
    error:
      row.error ??
      (!row.running && !row.finished_at
        ? "The import worker stopped before confirming the result."
        : null),
    result: row.result,
  };
}

const errorText = (code?: string) =>
  ["reauth", "http_401", "http_403"].includes(code ?? "")
    ? "Reconnect Boostcamp in Activity settings."
    : "Boostcamp history could not be imported. Try again shortly.";

async function finish(
  user: string,
  runId: string,
  result: Record<string, unknown> | null,
  error: string | null,
) {
  await inTransaction(postgresPool(), async (client) => {
    // Provider-specific state is updated only while this run still owns the connection.
    const updated=await client.query(`UPDATE integrations.connections SET summary=coalesce($3,summary),
      provider_state=jsonb_set(provider_state,'{latestWorkoutFinishedAt}',coalesce(to_jsonb(greatest((provider_state->>'latestWorkoutFinishedAt')::timestamptz,$4::timestamptz)),'null'::jsonb))
      WHERE user_id=$1 AND provider='boostcamp' AND running_id=$2`,[user,runId,result,result?.latestWorkoutFinishedAt??null]);
    if(updated.rowCount)await finishConnectionRun(client,user,"boostcamp",runId,{state:error?"failed":"success",result,error,connectionState:error?"unavailable":"connected",successful:!error});

  });
}

async function launch(config: Connection, runId: string, trigger: Trigger) {
  const user = config.user_id;
  try {
    const { rows: exercises } = await postgresConnection().query<{
      providerId: string;
      name: string;
    }>(
      'SELECT DISTINCT provider_id AS "providerId",name FROM training.exercise_variants WHERE user_id=$1',
      [user],
    );
    const priorAudit = programAuditSchema.safeParse((config.summary as { programAudit?: unknown } | null)?.programAudit);
    // First sync, every manual sync, or at most once per 24 hours for scheduled runs.
    const probeProgram = trigger === "manual" || !priorAudit.success ||
      Date.now() - Date.parse(priorAudit.data.checkedAt) >= 86_400_000;
    const response = await worker(
      {
        operation: "sync",
        cutoff: config.cutoff,
        refreshToken: unseal(user, "boostcamp", config.refresh_secret!),
        exercises,
        probeProgram,
      },
      12 * 60_000,
    );
    if (response.refreshToken)
      await postgresConnection().query(
        "UPDATE integrations.connections SET credential_secret=$3 WHERE user_id=$1 AND provider='boostcamp' AND running_id=$2 AND lease_until>now()",
        [user, runId, seal(user, "boostcamp", response.refreshToken)],
      );
    if (!response.ok || !response.workouts) {
      await finish(user, runId, null, errorText(response.code));
      return;
    }
    await inTransaction(postgresPool(), async (client) => {
      if(!(await fenceRun(client,user,"boostcamp",runId)))return;
      const stats = await saveWorkouts(client, user, response.workouts!);
      let programSync: Record<string, unknown> = { state: "unavailable", reason: "missing_program_result" };
      if (response.programResult?.state === "verified") {
        const plan = response.programResult.plan;
        try {
          programSync = await inSavepoint(() => saveProgram(client, user, plan));
        } catch {
          programSync = { state: "unavailable", reason: "program_storage_failed" };
        }
      } else if (response.programResult) programSync = response.programResult;
      const reviewCount = (response.reviewCount ?? 0) + stats.ambiguousSets;
      const review = [...(response.review ?? [])];
      if (stats.ambiguousSets > 0)
        review.unshift({ code: "set_identity_unresolved" });
      await finish(
        user,
        runId,
        {
          ...stats,
          create: stats.createdSets,
          update: stats.updatedSets,
          unchanged: stats.unchangedSets,
          attention: reviewCount > 0,
          reviewCount,
          review: review.slice(0, 30),
          programSync,
          ...(response.programAudit ? { programAudit: response.programAudit } : priorAudit.success ? { programAudit: priorAudit.data } : {}),
        },
        null,
      );
    });
    recordsChanged(user);
  } catch {
    await finish(user, runId, null, errorText());
  }
}

export async function startBoostcampRun(
  user: string,
  reuse: boolean,
  requestId?: string,
  trigger: Trigger = "manual",
) {
  const claim=await inTransaction(postgresPool(),async client=>{
    const claimed=await claimConnectionRun(client,user,"boostcamp",{trigger,requestId,reuse,cooldownMs:30000,leaseMs:780000,advanceSchedule:true});
    if(claimed.kind==="reused")return {runId:claimed.runId,reused:true,config:undefined};
    if(claimed.kind==="busy")throw new McpToolError(409,"A sync is already running. Try again shortly.","sync_busy",{retryAfterSeconds:5});
    if(claimed.kind==="cooldown")throw new McpToolError(429,"Wait 30 seconds before starting another sync.","sync_cooldown",{retryAfterSeconds:claimed.retryAfterSeconds});
    if(claimed.kind!=="claimed")throw new McpToolError(409,"Connect Boostcamp in Activity settings.","sync_not_configured");
    const {rows:[config]}=await client.query<Connection>(`SELECT ${connectionColumns} FROM integrations.connections WHERE id=$1`,[claimed.row.id]);
    return {runId:claimed.runId,reused:false,config};
  });
  if (claim.config) {
    const running = launch(claim.config, claim.runId, trigger);
    jobs.add(running);
    void running
      .catch(() => console.error("Could not save Boostcamp import status."))
      .finally(() => jobs.delete(running));
  }
  return {
    runId: claim.runId,
    state: "running" as const,
    reused: claim.reused,
  };
}

export function startBoostcampScheduler() {
  return startPoller({
    intervalMs: 30_000,
    errorMessage: "Boostcamp scheduler could not check for due imports.",
    async poll() {
      const { rows } = await postgresConnection().query<{ user_id: string }>(`
        SELECT user_id FROM integrations.connections WHERE provider='boostcamp' AND next_run<=CURRENT_TIMESTAMP AND credential_secret IS NOT NULL
          AND (lease_until IS NULL OR lease_until<=CURRENT_TIMESTAMP) ORDER BY next_run LIMIT 10
      `);
      for (const { user_id } of rows)
        if ((await modulesFor(user_id)).boostcamp)
          await startBoostcampRun(user_id, true, undefined, "scheduled").catch(() => undefined);
    },
    drain: async () => { await Promise.allSettled(jobs); },
  });
}
