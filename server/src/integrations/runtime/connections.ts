import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { seal, unseal } from "../../shared/credential-seal.js";
import { HttpError } from "../../shared/errors.js";
import { inTransaction, postgresConnection, postgresPool } from "../../shared/postgres.js";
import { ProviderFailure, type PullAdapter, type PullProvider } from "./registry.js";

type Connection = {
  external_account_id: string; credential_secret: string | null;
  state: string; running_id: string | null; lease_until: Date | null;
  retry_at: Date | null;
};
const purpose = (provider: PullProvider) => "provider:" + provider;
const locked = async (client: PoolClient, user: string, provider: PullProvider) =>
  (await client.query<Connection>("SELECT * FROM integrations.connections WHERE user_id=$1 AND provider=$2 FOR UPDATE", [user, provider])).rows[0];
function available(row?: Connection) {
  if (row?.lease_until && row.lease_until.getTime() > Date.now())
    throw new HttpError(409, "Provider sync is already running.");
}
export async function connectionStatus(user: string, provider: PullProvider) {
  const { rows } = await postgresConnection().query(
    "SELECT provider,state,credential_secret IS NOT NULL AS connected,last_attempt AS \"lastAttempt\",last_success AS \"lastSuccess\",retry_at AS \"retryAt\",coalesce(lease_until>now(),false) AS running FROM integrations.connections WHERE user_id=$1 AND provider=$2",
    [user, provider],
  );
  return rows[0] ?? { provider, state: "disconnected", connected: false, running: false };
}
export async function bindConnection<T, Selection>(user: string, adapter: PullAdapter<T, Selection>, secret: string, checkBinding?: (client:PoolClient,user:string,account:string)=>Promise<void>) {
  const account = await adapter.account(secret);
  return inTransaction(postgresPool(), async client => {
    // Serializes initial connection and import, including when a connection does not exist yet.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [user, adapter.id]);
    const prior = await locked(client, user, adapter.id);
    available(prior);
    await checkBinding?.(client,user,account);
    if (prior && prior.external_account_id !== account)
      throw new HttpError(409, "This provider is bound to a different account.");
    await client.query(
      "INSERT INTO integrations.connections(user_id,provider,external_account_id,credential_secret,state) VALUES($1,$2,$3,$4,'connected') ON CONFLICT(user_id,provider) DO UPDATE SET credential_secret=excluded.credential_secret,state='connected',retry_at=NULL",
      [user, adapter.id, account, seal(user, purpose(adapter.id), secret)],
    );
    return connectionStatus(user, adapter.id);
  });
}
export async function disconnect(user: string, provider: PullProvider) {
  return inTransaction(postgresPool(), async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [user, provider]);
    available(await locked(client, user, provider));
    await client.query("UPDATE integrations.connections SET credential_secret=NULL,state='disconnected',running_id=NULL,lease_until=NULL WHERE user_id=$1 AND provider=$2", [user, provider]);
    return connectionStatus(user, provider);
  });
}
export async function runPull<T, Selection, R>(user: string, adapter: PullAdapter<T, Selection>, selection: Selection, ingest: (client: PoolClient, value: T) => Promise<R>) {
  const provider = adapter.id, run = randomUUID();
  const claim = await inTransaction(postgresPool(), async client => {
    const row = await locked(client, user, provider);
    available(row);
    if (!row?.credential_secret || row.state === "auth_required")
      throw new HttpError(409, "Connect the provider first.");
    if (row.retry_at && row.retry_at.getTime() > Date.now())
      throw new HttpError(429, "Provider retry cooldown is active.");
    await client.query("UPDATE integrations.sync_runs SET state='interrupted',finished_at=now() WHERE user_id=$1 AND provider=$2 AND state='running'", [user, provider]);
    await client.query("INSERT INTO integrations.sync_runs(user_id,provider,id) VALUES($1,$2,$3)", [user, provider, run]);
    await client.query("UPDATE integrations.connections SET running_id=$3,lease_until=now()+interval '10 minutes',last_attempt=now(),retry_at=now()+interval '30 seconds' WHERE user_id=$1 AND provider=$2", [user,provider,run]);
    return { secret: row.credential_secret, account: row.external_account_id };
  });
  try {
    const outcome = await adapter.pull(unseal(user,purpose(provider),claim.secret),claim.account,selection);
    return await inTransaction(postgresPool(), async client => {
      const row = await locked(client,user,provider);
      if (row?.running_id !== run || !row.lease_until || row.lease_until.getTime() <= Date.now())
        throw new HttpError(409,"Provider run expired.");
      const result = await ingest(client,outcome.value);
      const state=outcome.failure?.code??(outcome.partial?"partial":"connected");
      await client.query("UPDATE integrations.sync_runs SET state=$5,finished_at=now(),result=$4 WHERE user_id=$1 AND provider=$2 AND id=$3",[user,provider,run,JSON.stringify(result),outcome.partial?"partial":"success"]);
      await client.query("UPDATE integrations.connections SET state=$4,last_success=CASE WHEN $4='connected' THEN now() ELSE last_success END,running_id=NULL,lease_until=NULL,retry_at=greatest(retry_at,$5::timestamptz) WHERE user_id=$1 AND provider=$2 AND running_id=$3",[user,provider,run,state,outcome.failure?.retryAt??null]);
      return result;
    });
  } catch (error) {
    const code = error instanceof ProviderFailure ? error.code : "unavailable";
    const retry = error instanceof ProviderFailure ? error.retryAt : null;
    await inTransaction(postgresPool(), async client => {
      await client.query("UPDATE integrations.sync_runs SET state=$4,finished_at=now() WHERE user_id=$1 AND provider=$2 AND id=$3 AND state='running'",[user,provider,run,code]);
      await client.query("UPDATE integrations.connections SET state=$4,running_id=NULL,lease_until=NULL,retry_at=greatest(retry_at,$5::timestamptz) WHERE user_id=$1 AND provider=$2 AND running_id=$3",[user,provider,run,code,retry]);
    });
    if (error instanceof HttpError) throw error;
    throw new HttpError(code==="auth_required" ? 409 : code==="rate_limited" ? 429 : 502, "Provider sync failed: "+code);
  }
}
