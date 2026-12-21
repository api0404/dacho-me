import type { PoolClient } from "pg";
import type { ProviderId } from "./registry.js";
import { fenceRun, finishConnectionRun } from "./runs.js";
import { inTransaction, postgresPool } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";

export type RunIdentity = {
  user: string | null;
  runId: string;
  trigger: "manual" | "scheduled";
};
export type RunStatus = {
  state: string;
  error?: string | null;
  connectionState?: string;
  retryAt?: Date | null;
  successful?: boolean;
};
export type RunCompletion<T> = RunStatus &
  (
    | { result: T; commit?: never }
    | { commit: (client: PoolClient) => Promise<T>; result?: never }
  );
export interface RunContext extends RunIdentity {
  readonly provider: ProviderId;
  // All persistent effects of an active run must pass this short transaction.
  // Never perform upstream network I/O inside write() or commit().
  write<T>(action: (client: PoolClient) => Promise<T>): Promise<T>;
}
export interface LifecycleAdapter<Selection, Result> {
  readonly id: ProviderId;
  execute(
    context: RunContext,
    selection: Selection,
  ): Promise<RunCompletion<Result>>;
  failure?(error: unknown): RunStatus & { result?: unknown };
}
export async function executeClaimed<S, R>(
  adapter: LifecycleAdapter<S, R>,
  identity: RunIdentity,
  selection: S,
): Promise<R> {
  const { user, runId } = identity;
  const provider = adapter.id;
  const write: RunContext["write"] = (action) =>
    inTransaction(postgresPool(), async (client) => {
      if (!(await fenceRun(client, user, provider, runId)))
        throw new HttpError(409, "Provider run expired.");
      return action(client);
    });
  const context: RunContext = { ...identity, provider, write };
  try {
    // Do not start upstream work with a stale or mismatched claim.
    await write(async () => undefined);
    const outcome = await adapter.execute(context, selection);
    return await write(async (client) => {
      const result =
        outcome.commit !== undefined
          ? await outcome.commit(client)
          : outcome.result;
      if (
        !(await finishConnectionRun(client, user, provider, runId, {
          ...outcome,
          result,
        }))
      )
        throw new HttpError(409, "Provider run expired.");
      return result;
    });
  } catch (error) {
    const failure = adapter.failure?.(error) ?? {
      state: "failed",
      error: "unavailable",
    };
    await inTransaction(postgresPool(), (client) =>
      finishConnectionRun(client, user, provider, runId, failure),
    );
    throw error;
  }
}

// Used by connection-management transactions before replacing credentials or
// resetting provider work. Also invalidates any expired run's write authority.
export async function assertConnectionIdle(client: PoolClient, id: string) {
  const {
    rows: [row],
  } = await client.query<{ active: boolean }>(
    "SELECT coalesce(lease_until>now(),false) AS active FROM integrations.connections WHERE id=$1 FOR UPDATE",
    [id],
  );
  if (row?.active)
    throw new HttpError(409, "A provider synchronization is running.");
  if (row) {
    await client.query(
      "UPDATE integrations.sync_runs SET state='interrupted',finished_at=now() WHERE connection_id=$1 AND state='running'",
      [id],
    );
    await client.query(
      "UPDATE integrations.connections SET running_id=NULL,lease_until=NULL WHERE id=$1",
      [id],
    );
  }
}
