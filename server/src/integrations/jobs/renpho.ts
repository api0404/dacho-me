import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import {
  postgresConnection,
  postgresPool,
  inTransaction,
} from "../../shared/postgres.js";
import { withAccountWrite } from "../../domains/identity/account-deletion.js";
import { modulesFor } from "../../domains/identity/modules.js";
import { recordsChanged } from "../../shared/record-events.js";
import { saveRenphoReadings } from "../../domains/weight/renpho-ingest.js";
import {
  loginRenpho,
  renphoAdapter,
  type RenphoReading,
} from "../providers/renpho.js";
import {
  bindConnection,
  connectionStatus,
  disconnect,
  runPull,
} from "../runtime/connections.js";
import { ProviderFailure } from "../runtime/registry.js";
import { assertConnectionIdle } from "../runtime/lifecycle.js";
import { startPoller } from "../runtime/poller.js";

async function requireWeight(user: string) {
  if (!(await modulesFor(user)).weight)
    throw new HttpError(403, "Weight access is unavailable.");
}
const input = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
  confirmOwner: z.literal(true),
});
const responseMessages: Record<string, string> = {
  login_response:
    "RENPHO returned an unreadable sign-in response. Try connecting again.",
  device_list: "RENPHO returned an unreadable scale list. Try syncing again.",
  measurement_history:
    "RENPHO returned an unreadable measurement history. Try syncing again.",
  measurement_record:
    "RENPHO returned a measurement with invalid data. Check your recent readings in RENPHO Health.",
  pagination:
    "RENPHO did not return a complete measurement history. Try syncing again.",
  owner:
    "RENPHO returned measurements that could not be matched to the account owner. Check the owner profile in RENPHO Health.",
};
function errorMessage(code: string, diagnostic?: string | null) {
  switch (code) {
    case "auth_required":
      return "RENPHO sign-in is required. Reconnect to continue syncing.";
    case "account_mismatch":
      return "This connection is linked to a different RENPHO account. Reconnect with the original account.";
    case "rate_limited":
      return "RENPHO is limiting requests. Try again later.";
    case "invalid_response":
      return (
        (diagnostic && Object.hasOwn(responseMessages, diagnostic)
          ? responseMessages[diagnostic]
          : undefined) ??
        "RENPHO returned data that could not be imported. Try syncing again."
      );
    default:
      return "Could not reach RENPHO. Try syncing again later.";
  }
}
export async function renphoStatus(user: string) {
  await requireWeight(user);
  const status = await connectionStatus(user, "renpho");
  const {
    rows: [row],
  } = await postgresConnection().query<{
    next_run: Date | null;
    last_error: string | null;
    summary: unknown;
    diagnostic: string | null;
  }>(
    `
    SELECT c.next_run,c.last_error,c.summary,(
      SELECT r.result->>'diagnostic' FROM integrations.sync_runs r
      WHERE r.user_id=c.user_id AND r.provider=c.provider
        AND r.started_at=c.last_attempt AND r.error=c.last_error
      ORDER BY r.id LIMIT 1
    ) AS diagnostic
    FROM integrations.connections c
    WHERE c.user_id=$1 AND c.provider='renpho'
  `,
    [user],
  );
  const lastError = status.connected ? (row?.last_error ?? null) : null;
  return {
    ...status,
    nextRun: row?.next_run ?? null,
    lastError,
    summary: row?.summary ?? null,
    lastErrorMessage: lastError
      ? errorMessage(lastError, row?.diagnostic)
      : null,
  };
}
export async function connectRenpho(user: string, body: unknown) {
  const parsed = input.safeParse(body);
  if (!parsed.success)
    throw new HttpError(
      400,
      "Enter RENPHO credentials and confirm the account owner's profile.",
    );
  return withAccountWrite(user, async () => {
    await requireWeight(user);
    try {
      const secret = await loginRenpho(parsed.data.email, parsed.data.password);
      await bindConnection(
        user,
        renphoAdapter,
        secret,
        async () => requireWeight(user),
        async (client) => {
          await client.query(
            "UPDATE integrations.connections SET next_run=now(),interval_minutes=60,last_error=NULL WHERE user_id=$1 AND provider='renpho'",
            [user],
          );
        },
      );
      return renphoStatus(user);
    } catch (error) {
      if (error instanceof ProviderFailure)
        throw new HttpError(
          error.code === "auth_required" ? 400 : 502,
          errorMessage(error.code, error.diagnostic),
        );
      throw error;
    }
  });
}
export async function disconnectRenpho(user: string) {
  return withAccountWrite(user, async () => {
    await requireWeight(user);
    await disconnect(user, "renpho");
    return renphoStatus(user);
  });
}
export async function queueRenpho(user: string) {
  return withAccountWrite(user, async () => {
    await requireWeight(user);
    await inTransaction(postgresPool(), async (client) => {
      await assertConnectionIdle(client, "renpho:" + user);
      const {
        rows: [row],
      } = await client.query<{
        credential_secret: string | null;
        state: string;
        retry_at: Date | null;
        last_attempt: Date | null;
      }>(
        "SELECT credential_secret,state,retry_at,last_attempt FROM integrations.connections WHERE user_id=$1 AND provider='renpho' FOR UPDATE",
        [user],
      );
      if (
        !row?.credential_secret ||
        ["auth_required", "account_mismatch"].includes(row.state)
      )
        throw new HttpError(409, "Connect RENPHO first.");
      if (
        (row.retry_at && row.retry_at.getTime() > Date.now()) ||
        (row.last_attempt && row.last_attempt.getTime() > Date.now() - 60000)
      )
        throw new HttpError(429, "Wait for the provider cooldown.");
      await client.query(
        "UPDATE integrations.connections SET next_run=now() WHERE user_id=$1 AND provider='renpho'",
        [user],
      );
    });
    return renphoStatus(user);
  });
}
async function syncNext(user: string) {
  return withAccountWrite(user, async () => {
    await requireWeight(user);
    const result = await runPull<
      RenphoReading[],
      { sync: true },
      Awaited<ReturnType<typeof saveRenphoReadings>>
    >(
      user,
      renphoAdapter,
      async (client, row) => {
        const {
          rows: [due],
        } = await client.query<{ next_run: Date | null }>(
          "SELECT next_run FROM integrations.connections WHERE id=$1",
          [row.id],
        );
        if (due?.next_run && due.next_run.getTime() > Date.now()) return null;
        await client.query(
          "UPDATE integrations.connections SET next_run=now()+interval '60 minutes' WHERE id=$1",
          [row.id],
        );
        return { sync: true };
      },
      async (client, readings) => {
        await requireWeight(user);
        const {
          rows: [connection],
        } = await client.query<{ external_account_id: string }>(
          "SELECT external_account_id FROM integrations.connections WHERE user_id=$1 AND provider='renpho'",
          [user],
        );
        if (!connection?.external_account_id)
          throw new ProviderFailure("account_mismatch");
        const stats = await saveRenphoReadings(
          client,
          user,
          connection.external_account_id,
          readings,
        );
        await client.query(
          "UPDATE integrations.connections SET summary=$2 WHERE user_id=$1 AND provider='renpho'",
          [user, JSON.stringify({ ...stats, received: readings.length })],
        );
        return stats;
      },
      { trigger: "scheduled", cooldownMs: 60000 },
    );
    if (result) recordsChanged(user);
  });
}
export function startRenphoScheduler() {
  return startPoller({
    intervalMs: 30000,
    immediate: true,
    errorMessage: "RENPHO scheduler could not check for due work.",
    async poll() {
      const { rows } = await postgresConnection().query<{
        user_id: string;
      }>(`SELECT c.user_id FROM integrations.connections c
        JOIN identity."user" u ON u.id=c.user_id LEFT JOIN identity.user_modules m ON m.user_id=c.user_id
        WHERE c.provider='renpho' AND (u.role='admin' OR m.weight=true) AND c.credential_secret IS NOT NULL
        AND c.state NOT IN ('auth_required','account_mismatch') AND (c.next_run IS NULL OR c.next_run<=now())
        AND (c.retry_at IS NULL OR c.retry_at<=now()) AND (c.lease_until IS NULL OR c.lease_until<=now())
        ORDER BY c.next_run NULLS FIRST LIMIT 1`);
      for (const row of rows)
        await syncNext(row.user_id).catch(() => undefined);
    },
  });
}
