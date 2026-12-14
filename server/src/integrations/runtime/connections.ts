import { claimConnectionRun,fenceRun,finishConnectionRun } from "./runs.js";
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
  const provider=adapter.id;
  const claim=await inTransaction(postgresPool(),client=>claimConnectionRun(client,user,provider,{trigger:"manual",leaseMs:600000,cooldownMs:30000,blockedStates:["auth_required"]}));
  if(claim.kind!=="claimed")throw new HttpError(claim.kind==="cooldown"?429:409,claim.kind==="cooldown"?"Provider retry cooldown is active.":claim.kind==="busy"?"Provider sync is already running.":"Connect the provider first.");
  const run=claim.runId;
  const secret=claim.row.credential_secret,account=claim.row.external_account_id;
  if(!secret||!account){
    await inTransaction(postgresPool(),client=>finishConnectionRun(client,user,provider,run,{state:"auth_required",connectionState:"auth_required"}));
    throw new HttpError(409,"Connect the provider first.");
  }
  try {
    const outcome = await adapter.pull(unseal(user,purpose(provider),secret),account,selection);
    return await inTransaction(postgresPool(), async client => {
      if (!(await fenceRun(client,user,provider,run)))
        throw new HttpError(409,"Provider run expired.");
      const result = await ingest(client,outcome.value);
      const state=outcome.failure?.code??(outcome.partial?"partial":"connected");
      await finishConnectionRun(client,user,provider,run,{state:outcome.partial?"partial":"success",result,connectionState:state,retryAt:outcome.failure?.retryAt,successful:!outcome.partial,error:outcome.failure?.code??null});
      return result;
    });
  } catch (error) {
    const code = error instanceof ProviderFailure ? error.code : "unavailable";
    const retry = error instanceof ProviderFailure ? error.retryAt : null;
    await inTransaction(postgresPool(),client=>finishConnectionRun(client,user,provider,run,{state:code,connectionState:code,retryAt:retry,error:code}));
    if (error instanceof HttpError) throw error;
    throw new HttpError(code==="auth_required" ? 409 : code==="rate_limited" ? 429 : 502, "Provider sync failed: "+code);
  }
}
