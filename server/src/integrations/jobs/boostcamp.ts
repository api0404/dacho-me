import { accountTimezone } from "../../shared/account-calendar.js";
import { startPoller } from "../runtime/poller.js";
import { claimConnectionRun } from "../runtime/runs.js";
import {
  executeClaimed,
  assertConnectionIdle,
  type LifecycleAdapter,
} from "../runtime/lifecycle.js";
import { recordsChanged } from "../../shared/record-events.js";
import { HttpError } from "../../shared/errors.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import {
  inTransaction,
  inSavepoint,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { withAccountWrite } from "../../domains/identity/account-deletion.js";
import { modulesFor } from "../../domains/identity/modules.js";
import { McpToolError } from "../../domains/integrations/tool-contract.js";
import { saveWorkouts } from "../../domains/training/ingest.js";
import { saveProgram } from "../../domains/training/boostcamp-program.js";
import { programAuditSchema, runBoostcamp } from "../providers/boostcamp.js";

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
        ? "The provider sync stopped before confirming the result."
        : null),
    result: row.result,
  };
}

const errorText = (code?: string) =>
  ["reauth", "http_401", "http_403"].includes(code ?? "")
    ? "Reconnect Boostcamp in Activity settings."
    : "Boostcamp history could not be imported. Try again shortly.";

export const boostcampLifecycle: LifecycleAdapter<
  Connection,
  Record<string, unknown> | null
> = {
  id: "boostcamp",
  async execute(context, config) {
    const user = config.user_id;
    if (context.user !== user)
      throw new HttpError(409, "Provider account mismatch.");
    const { rows: exercises } = await postgresConnection().query<{
      providerId: string;
      name: string;
    }>(
      'SELECT DISTINCT provider_id AS "providerId",name FROM training.exercise_variants WHERE user_id=$1',
      [user],
    );
    const priorAudit = programAuditSchema.safeParse(
      (config.summary as { programAudit?: unknown } | null)?.programAudit,
    );
    const probeProgram =
      context.trigger === "manual" ||
      !priorAudit.success ||
      Date.now() - Date.parse(priorAudit.data.checkedAt) >= 86_400_000;
    const response = await runBoostcamp(
      {
        operation: "sync",
        cutoff: config.cutoff,
        timezone: await accountTimezone(user),
        refreshToken: unseal(user, "boostcamp", config.refresh_secret!),
        exercises,
        probeProgram,
      },
      12 * 60_000,
    );
    // Refresh tokens may rotate even on a failed workout response.
    if (response.refreshToken) {
      const secret = seal(user, "boostcamp", response.refreshToken);
      await context.write((client) =>
        client.query(
          "UPDATE integrations.connections SET credential_secret=$3 WHERE user_id=$1 AND provider='boostcamp' AND running_id=$2",
          [user, context.runId, secret],
        ),
      );
    }
    if (!response.ok || !response.workouts) {
      const auth = ["reauth", "http_401", "http_403"].includes(
        response.code ?? "",
      );
      return {
        state: "failed",
        connectionState: auth ? "auth_required" : "unavailable",
        error: errorText(response.code),
        result: null,
      };
    }
    return {
      state: "success",
      connectionState: "connected",
      successful: true,
      async commit(client) {
        const stats = await saveWorkouts(client, user, response.workouts!);
        let programSync: Record<string, unknown> = {
          state: "unavailable",
          reason: "missing_program_result",
        };
        if (response.programResult?.state === "verified") {
          const plan = response.programResult.plan;
          try {
            programSync = await inSavepoint(() =>
              saveProgram(client, user, plan),
            );
          } catch {
            programSync = {
              state: "unavailable",
              reason: "program_storage_failed",
            };
          }
        } else if (response.programResult) programSync = response.programResult;
        const reviewCount = (response.reviewCount ?? 0) + stats.ambiguousSets;
        const review = [...(response.review ?? [])];
        if (stats.ambiguousSets > 0)
          review.unshift({ code: "set_identity_unresolved" });
        const result = {
          ...stats,
          create: stats.createdSets,
          update: stats.updatedSets,
          unchanged: stats.unchangedSets,
          attention: reviewCount > 0,
          reviewCount,
          review: review.slice(0, 30),
          programSync,
          ...(response.programAudit
            ? { programAudit: response.programAudit }
            : priorAudit.success
              ? { programAudit: priorAudit.data }
              : {}),
        };
        await client.query(
          `UPDATE integrations.connections SET summary=$3,
          provider_state=jsonb_set(provider_state,'{latestWorkoutFinishedAt}',coalesce(to_jsonb(greatest((provider_state->>'latestWorkoutFinishedAt')::timestamptz,$4::timestamptz)),'null'::jsonb))
          WHERE user_id=$1 AND provider='boostcamp' AND running_id=$2`,
          [user, context.runId, result, result.latestWorkoutFinishedAt ?? null],
        );
        return result;
      },
    };
  },
  failure: () => ({
    state: "failed",
    connectionState: "unavailable",
    error: errorText(),
  }),
};
async function launch(config: Connection, runId: string, trigger: Trigger) {
  const result = await executeClaimed(
    boostcampLifecycle,
    { user: config.user_id, runId, trigger },
    config,
  );
  if (result) recordsChanged(config.user_id);
}

export async function startBoostcampRun(
  user: string,
  reuse: boolean,
  requestId?: string,
  trigger: Trigger = "manual",
) {
  const claim = await withAccountWrite(user, () =>
    inTransaction(postgresPool(), async (client) => {
      const claimed = await claimConnectionRun(client, user, "boostcamp", {
        trigger,
        requestId,
        reuse,
        cooldownMs: 30000,
        leaseMs: 780000,
        advanceSchedule: true,
        blockedStates: ["auth_required"],
      });
      if (claimed.kind === "reused")
        return { runId: claimed.runId, reused: true, config: undefined };
      if (claimed.kind === "busy")
        throw new McpToolError(
          409,
          "A sync is already running. Try again shortly.",
          "sync_busy",
          { retryAfterSeconds: 5 },
        );
      if (claimed.kind === "cooldown")
        throw new McpToolError(
          429,
          "Wait 30 seconds before starting another sync.",
          "sync_cooldown",
          { retryAfterSeconds: claimed.retryAfterSeconds },
        );
      if (claimed.kind !== "claimed")
        throw new McpToolError(
          409,
          "Connect Boostcamp in Activity settings.",
          "sync_not_configured",
        );
      const {
        rows: [config],
      } = await client.query<Connection>(
        `SELECT ${connectionColumns} FROM integrations.connections WHERE id=$1`,
        [claimed.row.id],
      );
      return { runId: claimed.runId, reused: false, config };
    }),
  );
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
        SELECT user_id FROM integrations.connections WHERE provider='boostcamp' AND next_run<=CURRENT_TIMESTAMP AND credential_secret IS NOT NULL AND state<>'auth_required'
          AND (lease_until IS NULL OR lease_until<=CURRENT_TIMESTAMP) ORDER BY next_run LIMIT 10
      `);
      for (const { user_id } of rows)
        if ((await modulesFor(user_id)).boostcamp)
          await startBoostcampRun(user_id, true, undefined, "scheduled").catch(
            () => undefined,
          );
    },
    drain: async () => {
      await Promise.allSettled(jobs);
    },
  });
}

export async function configureBoostcampSchedule(
  user: string,
  minutes: number,
) {
  return withAccountWrite(user, async () => {
    await postgresConnection().query(
      `
      INSERT INTO integrations.connections AS previous (user_id,provider,configuration,interval_minutes)
      VALUES ($1,'boostcamp',jsonb_build_object('cutoff',CURRENT_DATE::text),$2)
      ON CONFLICT (user_id,provider) DO UPDATE SET interval_minutes=excluded.interval_minutes,
        next_run=CASE WHEN previous.credential_secret IS NOT NULL THEN CURRENT_TIMESTAMP+make_interval(mins=>excluded.interval_minutes) END
    `,
      [user, minutes],
    );
    return status(user);
  });
}
export async function connectBoostcamp(
  user: string,
  credentials: { email: string; password: string },
) {
  return withAccountWrite(user, async () => {
    await inTransaction(postgresPool(), (client) =>
      assertConnectionIdle(client, "boostcamp:" + user),
    );
    const outcome = await runBoostcamp(
      { operation: "connect", ...credentials },
      35_000,
    );
    if (!outcome.ok || !outcome.refreshToken)
      throw new HttpError(
        422,
        "Boostcamp sign-in failed. Check your email and password.",
      );
    const secret = seal(user, "boostcamp", outcome.refreshToken);
    await inTransaction(postgresPool(), async (client) => {
      await client.query(
        `INSERT INTO integrations.connections(user_id,provider,configuration,interval_minutes)
        VALUES($1,'boostcamp',jsonb_build_object('cutoff',CURRENT_DATE::text),20) ON CONFLICT(user_id,provider) DO NOTHING`,
        [user],
      );
      await assertConnectionIdle(client, "boostcamp:" + user);
      await client.query(
        `UPDATE integrations.connections SET credential_secret=$2,next_run=CURRENT_TIMESTAMP,
        last_error=NULL,state='connected',retry_at=NULL WHERE user_id=$1 AND provider='boostcamp'`,
        [user, secret],
      );
    });
    return status(user);
  });
}
export async function disconnectBoostcamp(user: string) {
  return withAccountWrite(user, async () => {
    await inTransaction(postgresPool(), async (client) => {
      await assertConnectionIdle(client, "boostcamp:" + user);
      await client.query(
        `UPDATE integrations.connections SET credential_secret=NULL,next_run=NULL,
        last_error=NULL,state='disconnected',retry_at=NULL WHERE user_id=$1 AND provider='boostcamp'`,
        [user],
      );
    });
    return status(user);
  });
}
