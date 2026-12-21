import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { providers, type ProviderId } from "./registry.js";
type Trigger = "manual" | "scheduled";
export type ConnectionRow = {
  id: string;
  user_id: string | null;
  provider: ProviderId;
  external_account_id: string | null;
  credential_secret: string | null;
  state: string;
  running_id: string | null;
  lease_until: Date | null;
  last_attempt: Date | null;
  retry_at: Date | null;
};
export function connectionId(user: string | null, provider: ProviderId) {
  if ((user === null) !== (providers[provider].scope === "system"))
    throw new Error("Invalid provider owner scope.");
  return user === null ? provider : provider + ":" + user;
}
type Claim =
  | { kind: "claimed"; runId: string; row: ConnectionRow }
  | { kind: "reused"; runId: string }
  | { kind: "busy" | "disconnected" | "idle" }
  | { kind: "cooldown"; retryAfterSeconds: number };
export async function claimConnectionRun(
  client: PoolClient,
  user: string | null,
  provider: ProviderId,
  options: {
    trigger: Trigger;
    leaseMs: number;
    cooldownMs?: number;
    reuse?: boolean;
    requestId?: string;
    advanceSchedule?: boolean;
    blockedStates?: string[];
    beforeStart?: (row: ConnectionRow) => Promise<boolean>;
  },
): Promise<Claim> {
  const id = connectionId(user, provider);
  const {
    rows: [row],
  } = await client.query<ConnectionRow>(
    "SELECT * FROM integrations.connections WHERE id=$1 FOR UPDATE",
    [id],
  );
  if (options.requestId) {
    const {
      rows: [prior],
    } = await client.query<{ id: string }>(
      "SELECT id FROM integrations.sync_runs WHERE connection_id=$1 AND request_id=$2",
      [id, options.requestId],
    );
    if (prior) return { kind: "reused", runId: prior.id };
  }
  if (!row?.credential_secret || options.blockedStates?.includes(row.state))
    return { kind: "disconnected" };
  if (row.lease_until && row.lease_until.getTime() > Date.now()) {
    return options.reuse && row.running_id
      ? { kind: "reused", runId: row.running_id }
      : { kind: "busy" };
  }
  const retry = Math.max(
    row.retry_at?.getTime() ?? 0,
    (row.last_attempt?.getTime() ?? 0) + (options.cooldownMs ?? 0),
  );
  if (retry > Date.now())
    return {
      kind: "cooldown",
      retryAfterSeconds: Math.ceil((retry - Date.now()) / 1000),
    };
  if (options.beforeStart && !(await options.beforeStart(row)))
    return { kind: "idle" };
  const runId = randomUUID();
  await client.query(
    "UPDATE integrations.sync_runs SET state='interrupted',finished_at=now() WHERE connection_id=$1 AND state='running'",
    [id],
  );
  await client.query(
    "INSERT INTO integrations.sync_runs(user_id,provider,id,trigger,request_id) VALUES($1,$2,$3,$4,$5)",
    [user, provider, runId, options.trigger, options.requestId ?? null],
  );
  await client.query(
    `UPDATE integrations.connections SET running_id=$2,lease_until=now()+($3::double precision*interval '1 millisecond'),last_attempt=now(),
    next_run=CASE WHEN $4 THEN now()+make_interval(mins=>interval_minutes) ELSE next_run END,last_error=NULL WHERE id=$1`,
    [id, runId, options.leaseMs, !!options.advanceSchedule],
  );
  return { kind: "claimed", runId, row };
}
export async function fenceRun(
  client: PoolClient,
  user: string | null,
  provider: ProviderId,
  runId: string,
) {
  const result = await client.query(
    "SELECT 1 FROM integrations.connections WHERE id=$1 AND running_id=$2 AND lease_until>now() FOR UPDATE",
    [connectionId(user, provider), runId],
  );
  return !!result.rowCount;
}
export async function finishConnectionRun(
  client: PoolClient,
  user: string | null,
  provider: ProviderId,
  runId: string,
  options: {
    state: string;
    result?: unknown;
    error?: string | null;
    connectionState?: string;
    retryAt?: Date | null;
    successful?: boolean;
  },
) {
  const id = connectionId(user, provider);
  const fenced = await client.query(
    "SELECT 1 FROM integrations.connections WHERE id=$1 AND running_id=$2 AND lease_until>now() FOR UPDATE",
    [id, runId],
  );
  if (!fenced.rowCount) return false;
  await client.query(
    "UPDATE integrations.sync_runs SET state=$3,finished_at=now(),result=$4,error=$5 WHERE connection_id=$1 AND id=$2 AND state='running'",
    [
      id,
      runId,
      options.state,
      options.result === undefined ? null : JSON.stringify(options.result),
      options.error ?? null,
    ],
  );
  await client.query(
    `UPDATE integrations.connections SET running_id=NULL,lease_until=NULL,state=coalesce($3,state),last_error=$4,
    last_success=CASE WHEN $5 THEN now() ELSE last_success END,retry_at=greatest(retry_at,$6::timestamptz) WHERE id=$1 AND running_id=$2`,
    [
      id,
      runId,
      options.connectionState ?? null,
      options.error ?? null,
      !!options.successful,
      options.retryAt ?? null,
    ],
  );
  return true;
}
