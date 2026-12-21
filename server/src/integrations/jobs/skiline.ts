import type { PoolClient } from "pg";
import {
  skilineSeasons,
  nextSeason,
  newProgress,
  progress,
  type Progress,
} from "../providers/skiline-discovery.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { recordsChanged } from "../../shared/record-events.js";
import { withAccountWrite } from "../../domains/identity/account-deletion.js";
import { modulesFor } from "../../domains/identity/modules.js";
import {
  saveSnapshot,
  checkSkilineBinding,
} from "../../domains/physical-activity/skiline-ingest.js";
import { ProviderFailure } from "../runtime/registry.js";
import type { SkiSnapshot } from "../providers/skiline-model.js";
import {
  bindConnection,
  connectionStatus,
  disconnect,
  runPull,
} from "../runtime/connections.js";
import { assertConnectionIdle } from "../runtime/lifecycle.js";
import { startPoller } from "../runtime/poller.js";
import {
  skilineAdapter,
  requestCode,
  exchangeCode,
  validSession,
  type SkiSelection,
} from "../providers/skiline.js";

type Selection = SkiSelection & { history: boolean; progress: Progress };
async function auth<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ProviderFailure)
      throw new HttpError(
        error.code === "rate_limited"
          ? 429
          : error.code === "auth_required"
            ? 400
            : 502,
        "Skiline: " + error.code,
      );
    throw error;
  }
}
async function queue(client: PoolClient, user: string, reset = false) {
  if (reset) {
    await client.query(
      "UPDATE integrations.connections SET provider_state=$2,next_run=now(),retry_at=NULL,last_error=NULL WHERE user_id=$1 AND provider='skiline'",
      [user, JSON.stringify(newProgress())],
    );
  } else {
    await client.query(
      "UPDATE integrations.connections SET next_run=now() WHERE user_id=$1 AND provider='skiline'",
      [user],
    );
  }
}
export async function skilineStatus(user: string) {
  const connection = await connectionStatus(user, "skiline");
  const {
    rows: [row],
  } = await postgresConnection().query<{
    provider_state: unknown;
    next_run: Date | null;
    last_error: string | null;
  }>(
    "SELECT provider_state,next_run,last_error FROM integrations.connections WHERE user_id=$1 AND provider='skiline'",
    [user],
  );
  const {
    rows: [counts],
  } = await postgresConnection().query<{
    records: number;
    profiles: number;
    sessions: number;
  }>(
    "SELECT count(*)::int AS records,count(graph)::int AS profiles,count(DISTINCT session_id)::int AS sessions FROM skiline.days WHERE user_id=$1",
    [user],
  );
  const state = progress(row?.provider_state),
    seasons = skilineSeasons(),
    completed = seasons.filter((s) => state.completed.includes(s)).length;
  return {
    ...connection,
    ...counts,
    nextRun: row?.next_run ?? null,
    lastError: row?.last_error ?? null,
    discovery: {
      total: seasons.length,
      completed,
      lastCompletedAt: state.lastCompletedAt ?? null,
    },
  };
}
export const requestSkilineCode = (user: string, email: string) =>
  withAccountWrite(user, () => auth(() => requestCode(email)));
export const connectSkilineCode = (user: string, email: string, code: string) =>
  withAccountWrite(user, () =>
    auth(async () =>
      bindConnection(
        user,
        skilineAdapter,
        await exchangeCode(email, code),
        checkSkilineBinding,
        (client) => queue(client, user),
      ),
    ),
  );
export const connectSkilineToken = (user: string, token: string) =>
  withAccountWrite(user, () =>
    auth(() =>
      bindConnection(
        user,
        skilineAdapter,
        validSession(token),
        checkSkilineBinding,
        (client) => queue(client, user),
      ),
    ),
  );
export const disconnectSkiline = (user: string) =>
  withAccountWrite(user, () => disconnect(user, "skiline"));
export async function refreshSkilineHistory(user: string) {
  return withAccountWrite(user, async () => {
    await inTransaction(postgresPool(), async (client) => {
      await assertConnectionIdle(client, "skiline:" + user);
      const {
        rows: [row],
      } = await client.query<{
        credential_secret: string | null;
        state: string;
        retry_at: Date | null;
      }>(
        "SELECT credential_secret,state,retry_at FROM integrations.connections WHERE user_id=$1 AND provider='skiline' FOR UPDATE",
        [user],
      );
      if (
        !row?.credential_secret ||
        ["auth_required", "account_mismatch"].includes(row.state)
      )
        throw new HttpError(409, "Connect Skiline first.");
      if (row.retry_at && row.retry_at.getTime() > Date.now())
        throw new HttpError(
          429,
          "Wait until the provider retry cooldown has passed.",
        );
      await queue(client, user, true);
    });
    return skilineStatus(user);
  });
}
async function syncNext(user: string) {
  return withAccountWrite(user, async () => {
    if (!(await modulesFor(user)).boostcamp) return;
    const result = await runPull<
      SkiSnapshot,
      Selection,
      Awaited<ReturnType<typeof saveSnapshot>>
    >(
      user,
      skilineAdapter,
      async (client): Promise<Selection | null> => {
        const {
          rows: [row],
        } = await client.query<{
          provider_state: unknown;
          next_run: Date | null;
        }>(
          "SELECT provider_state,next_run FROM integrations.connections WHERE user_id=$1 AND provider='skiline'",
          [user],
        );
        if (!row || (row.next_run && row.next_run.getTime() > Date.now()))
          return null;
        const { state, season, history } = nextSeason(row.provider_state);
        if (season === undefined) return null;
        state.attempted[String(season)] = Date.now();
        // Persist an attempt before doing upstream I/O. A crash or failure
        // automatically resumes later, without repeatedly claiming a bad season.
        await client.query(
          "UPDATE integrations.connections SET provider_state=$2,next_run=now()+interval '5 minutes' WHERE user_id=$1 AND provider='skiline'",
          [user, JSON.stringify(state)],
        );
        const { rows } = await client.query<{
          day_id: string;
          graph_updated_at: Date | null;
        }>(
          "SELECT day_id,graph_updated_at FROM skiline.days WHERE user_id=$1 AND season=$2",
          [user, season],
        );
        return {
          season,
          history,
          progress: state,
          refreshSince: history ? state.since : undefined,
          graphReads: rows.map((r) => ({
            id: r.day_id,
            at: r.graph_updated_at?.toISOString() ?? null,
          })),
        };
      },
      async (client, snapshot, selection, outcome) => {
        const selected = selection;
        if (!(await modulesFor(user)).boostcamp)
          throw new HttpError(403, "Activity access was revoked.");
        const stats = await saveSnapshot(client, user, snapshot);
        const state = selected.progress;
        if (
          selected.history &&
          !outcome.partial &&
          !state.completed.includes(selected.season)
        )
          state.completed.push(selected.season);
        const remaining = skilineSeasons().some(
          (s) => !state.completed.includes(s),
        );
        if (!remaining && selected.history)
          state.lastCompletedAt = new Date().toISOString();
        const seconds = outcome.failure
          ? 300
          : remaining || outcome.partial
            ? 5
            : 21600;
        await client.query(
          "UPDATE integrations.connections SET provider_state=$2,summary=$3,next_run=now()+($4::integer*interval '1 second') WHERE user_id=$1 AND provider='skiline'",
          [
            user,
            JSON.stringify(state),
            JSON.stringify({ season: selected.season, ...stats }),
            seconds,
          ],
        );
        return stats;
      },
      { trigger: "scheduled" },
    );
    if (result) recordsChanged(user);
  });
}
export function startSkilineScheduler() {
  return startPoller({
    intervalMs: 5000,
    immediate: true,
    errorMessage: "Skiline scheduler could not check for due work.",
    async poll() {
      const { rows } = await postgresConnection().query<{ user_id: string }>(`
        SELECT c.user_id FROM integrations.connections c
          JOIN identity."user" u ON u.id=c.user_id
          LEFT JOIN identity.user_modules m ON m.user_id=c.user_id
          WHERE c.provider='skiline' AND (u.role='admin' OR m.boostcamp=true)
          AND c.credential_secret IS NOT NULL AND c.state NOT IN ('auth_required','account_mismatch')
          AND (c.next_run IS NULL OR c.next_run<=now()) AND (c.retry_at IS NULL OR c.retry_at<=now())
          AND (c.lease_until IS NULL OR c.lease_until<=now()) ORDER BY c.next_run NULLS FIRST LIMIT 1
      `);
      for (const { user_id } of rows)
        await syncNext(user_id).catch(() => undefined);
    },
  });
}
