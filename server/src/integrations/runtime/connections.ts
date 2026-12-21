import { claimConnectionRun, type ConnectionRow } from "./runs.js";
import type { PoolClient } from "pg";
import {
  executeClaimed,
  assertConnectionIdle,
  type LifecycleAdapter,
} from "./lifecycle.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import {
  ProviderFailure,
  type PullAdapter,
  type PullProvider,
} from "./registry.js";

type Connection = {
  external_account_id: string;
  credential_secret: string | null;
  state: string;
  running_id: string | null;
  lease_until: Date | null;
  retry_at: Date | null;
};
const purpose = (provider: PullProvider) => "provider:" + provider;
const locked = async (
  client: PoolClient,
  user: string,
  provider: PullProvider,
) =>
  (
    await client.query<Connection>(
      "SELECT * FROM integrations.connections WHERE user_id=$1 AND provider=$2 FOR UPDATE",
      [user, provider],
    )
  ).rows[0];
function available(row?: Connection) {
  if (row?.lease_until && row.lease_until.getTime() > Date.now())
    throw new HttpError(409, "Provider sync is already running.");
}
export async function connectionStatus(user: string, provider: PullProvider) {
  const { rows } = await postgresConnection().query(
    'SELECT provider,state,credential_secret IS NOT NULL AS connected,last_attempt AS "lastAttempt",last_success AS "lastSuccess",retry_at AS "retryAt",coalesce(lease_until>now(),false) AS running FROM integrations.connections WHERE user_id=$1 AND provider=$2',
    [user, provider],
  );
  return (
    rows[0] ?? {
      provider,
      state: "disconnected",
      connected: false,
      running: false,
    }
  );
}
export async function bindConnection<T, Selection>(
  user: string,
  adapter: PullAdapter<T, Selection>,
  secret: string,
  checkBinding?: (
    client: PoolClient,
    user: string,
    account: string,
  ) => Promise<void>,
  afterBind?: (client: PoolClient) => Promise<void>,
) {
  const account = await adapter.account(secret);
  return inTransaction(postgresPool(), async (client) => {
    // Serializes initial connection and import, including when a connection does not exist yet.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",
      [user, adapter.id],
    );
    const prior = await locked(client, user, adapter.id);
    available(prior);
    await assertConnectionIdle(client, adapter.id + ":" + user);
    await checkBinding?.(client, user, account);
    if (prior && prior.external_account_id !== account)
      throw new HttpError(
        409,
        "This provider is bound to a different account.",
      );
    await client.query(
      "INSERT INTO integrations.connections(user_id,provider,external_account_id,credential_secret,state) VALUES($1,$2,$3,$4,'connected') ON CONFLICT(user_id,provider) DO UPDATE SET credential_secret=excluded.credential_secret,state='connected',retry_at=NULL",
      [user, adapter.id, account, seal(user, purpose(adapter.id), secret)],
    );
    await afterBind?.(client);
    return connectionStatus(user, adapter.id);
  });
}
export async function disconnect(user: string, provider: PullProvider) {
  return inTransaction(postgresPool(), async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",
      [user, provider],
    );
    available(await locked(client, user, provider));
    await assertConnectionIdle(client, provider + ":" + user);
    await client.query(
      "UPDATE integrations.connections SET credential_secret=NULL,state='disconnected',running_id=NULL,lease_until=NULL,next_run=NULL,retry_at=NULL WHERE user_id=$1 AND provider=$2",
      [user, provider],
    );
    return connectionStatus(user, provider);
  });
}
// A provider selects one bounded unit of work under the shared connection lock.
export async function runPull<T, Selection, R>(
  user: string,
  adapter: PullAdapter<T, Selection>,
  prepare: (
    client: PoolClient,
    row: ConnectionRow,
  ) => Promise<Selection | null>,
  ingest: (
    client: PoolClient,
    value: T,
    selection: Selection,
    outcome: { partial: boolean; failure?: ProviderFailure },
  ) => Promise<R>,
  options: { trigger: "manual" | "scheduled"; cooldownMs?: number },
): Promise<R | null> {
  const provider = adapter.id;
  const claim = await inTransaction(postgresPool(), async (client) => {
    let selection: Selection | null = null;
    const run = await claimConnectionRun(client, user, provider, {
      trigger: options.trigger,
      leaseMs: 600000,
      cooldownMs: options.cooldownMs ?? 0,
      blockedStates: ["auth_required", "account_mismatch"],
      beforeStart: async (row) => {
        selection = await prepare(client, row);
        return selection !== null;
      },
    });
    return { run, selection: selection as Selection | null };
  });
  if (claim.run.kind !== "claimed" || claim.selection === null) return null;
  const run = claim.run.runId;
  const secret = claim.run.row.credential_secret,
    account = claim.run.row.external_account_id;
  const lifecycle: LifecycleAdapter<Selection, R> = {
    id: provider,
    async execute(_context, selection) {
      if (!secret || !account) throw new ProviderFailure("auth_required");
      const outcome = await adapter.pull(
        unseal(user, purpose(provider), secret),
        account,
        selection,
      );
      return {
        state: outcome.partial ? "partial" : "success",
        connectionState:
          outcome.failure?.code ?? (outcome.partial ? "partial" : "connected"),
        retryAt: outcome.failure?.retryAt,
        successful: !outcome.partial,
        error: outcome.failure?.code ?? null,
        commit: (client) => ingest(client, outcome.value, selection, outcome),
      };
    },
    failure(error) {
      const code =
        error instanceof ProviderFailure ? error.code : "unavailable";
      return {
        state: code,
        connectionState: code,
        retryAt: error instanceof ProviderFailure ? error.retryAt : null,
        error: code,
        ...(error instanceof ProviderFailure && error.diagnostic
          ? { result: { diagnostic: error.diagnostic } }
          : {}),
      };
    },
  };
  return executeClaimed(
    lifecycle,
    { user, runId: run, trigger: options.trigger },
    claim.selection,
  );
}
