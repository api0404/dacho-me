import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { seal, unseal } from "../../shared/credential-seal.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { claimConnectionRun } from "../runtime/runs.js";
import {
  assertConnectionIdle,
  executeClaimed,
  type LifecycleAdapter,
  type RunContext,
  type RunStatus,
} from "../runtime/lifecycle.js";
import { startPoller } from "../runtime/poller.js";
import {
  MySports,
  ProviderError,
  currentHour,
  todayHours,
  weeklyForecast,
  directoryTenant,
  type MemberSession,
} from "../providers/mysports.js";
import {
  claimStudio,
  connection,
  studios,
  needsProviderForecast,
  saveForecast,
  saveObservation,
  pollInterval,
  type Studio,
} from "../../domains/occupancy/storage.js";

const connectionScope = "global:occupancy:mysports";
const secretField = "member-session",
  credentialField = "member-credentials";
const ceiling = 60 * 60_000;
let running: Promise<void> | undefined;
export const credentialInput = z.object({
  username: z.string().trim().email().max(254),
  password: z.string().min(1).max(1024),
});
type Credentials = z.infer<typeof credentialInput>;
function credentials(encrypted: string | null): Credentials | null {
  if (!encrypted) return null;
  try {
    return credentialInput.parse(
      JSON.parse(unseal(connectionScope, credentialField, encrypted)),
    );
  } catch {
    return null;
  }
}
async function openSession(): Promise<MemberSession> {
  const encrypted = (await connection()).session_secret;
  if (!encrypted) return {};
  try {
    return JSON.parse(
      unseal(connectionScope, secretField, encrypted),
    ) as MemberSession;
  } catch {
    return {};
  }
}
function storeSession(context: RunContext, provider: MySports) {
  return context.write((client) =>
    client.query(
      "UPDATE integrations.connections SET session_secret=$1 WHERE id='mysports'",
      [
        provider.hasSession
          ? seal(connectionScope, secretField, JSON.stringify(provider.session))
          : null,
      ],
    ),
  );
}
async function authenticate(
  context: RunContext,
  provider: MySports,
  studio: Studio,
  auth: Credentials,
) {
  try {
    await provider.login(studio.tenant, auth.username, auth.password);
    await storeSession(context, provider);
    await context.write((client) =>
      client.query(
        "UPDATE integrations.connections SET state='connected',retry_at=to_timestamp(0) WHERE id='mysports'",
      ),
    );
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const status = error instanceof ProviderError ? error.status : 502;
    await context.write((client) =>
      client.query(
        "UPDATE integrations.connections SET state=$1,retry_at=$2 WHERE id='mysports'",
        [
          status === 401 || status === 403
            ? "reauthentication-required"
            : "unavailable",
          new Date(
            Math.max(
              Date.now() + pollInterval,
              error instanceof ProviderError ? (error.retryAt ?? 0) : 0,
            ),
          ),
        ],
      ),
    );
    throw error;
  }
}
async function collect(
  context: RunContext,
  studio: Studio,
  auth: Credentials,
): Promise<RunStatus> {
  let provider = new MySports(await openSession());
  try {
    const hadSession = provider.hasSession;
    if (!hadSession) await authenticate(context, provider, studio, auth);
    async function read() {
      if (!studio.last_success) {
        const visibility = await provider.utilization(studio, "reveal");
        if ((visibility as { value?: boolean } | null)?.value !== true)
          throw new ProviderError(403);
      }
      return provider.utilization(studio, "v2/today");
    }
    let value: unknown;
    try {
      value = await read();
    } catch (error) {
      if (!(error instanceof ProviderError) || error.status !== 401)
        throw error;
      provider = new MySports({});
      await storeSession(context, provider);
      try {
        if (!hadSession) throw error;
        await authenticate(context, provider, studio, auth);
        value = await read();
      } catch (afterLogin) {
        if (afterLogin instanceof ProviderError && afterLogin.status === 401)
          await context.write((client) =>
            client.query(
              "UPDATE integrations.connections SET state='reauthentication-required',session_secret=NULL WHERE id='mysports'",
            ),
          );
        throw afterLogin;
      }
    }
    const now = Date.now(),
      current = currentHour(todayHours(value), now);
    // Observation and model writes remain domain-owned. The transaction holds
    // the provider fence, not a network request.
    await context.write(async (client) => {
      await saveObservation(studio, now, current);
      await storeSession(context, provider);
      await client.query(
        "UPDATE integrations.connections SET state='connected',last_success=$1,retry_at=to_timestamp(0) WHERE id='mysports'",
        [new Date(now)],
      );
    });
    if (current && studio.forecast_due <= now) {
      if (!(await needsProviderForecast(studio, now))) {
        await context.write((client) =>
          client.query(
            "UPDATE occupancy.studios SET forecast_due=$1 WHERE id=$2",
            [new Date(now + 24 * ceiling), studio.id],
          ),
        );
        return { state: "success" };
      }
      try {
        const week = await provider.utilization(studio, "v2/historic/week"),
          issued = Date.now();
        await context.write(async () => {
          await saveForecast(
            studio,
            issued,
            weeklyForecast(week, issued, current.start, studio.time_zone),
          );
          await storeSession(context, provider);
        });
      } catch (error) {
        // A stale lease is not a provider forecast failure.
        if (error instanceof HttpError) throw error;
        if (error instanceof ProviderError) {
          if (error.status === 429)
            await context.write((client) =>
              client.query(
                "UPDATE integrations.connections SET retry_at=$1 WHERE id='mysports'",
                [
                  new Date(
                    Math.max(Date.now() + pollInterval, error.retryAt ?? 0),
                  ),
                ],
              ),
            );
          if (error.status === 403 || error.status === 404)
            await context.write((client) =>
              client.query(
                "UPDATE occupancy.studios SET forecast_due=$1 WHERE id=$2",
                [new Date(Date.now() + 24 * ceiling), studio.id],
              ),
            );
        }
        // Keep the successful observation even if forecast enrichment fails.
        return { state: "partial", error: "forecast_unavailable" };
      }
    }
    return { state: "success" };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const now = Date.now(),
      status = error instanceof ProviderError ? error.status : 502;
    const delay = Math.min(
      ceiling,
      pollInterval * 2 ** Math.min(studio.failures, 5),
    );
    const unavailable = status === 403 || status === 404;
    const next = unavailable
      ? "infinity"
      : new Date(
          Math.max(
            now + delay,
            error instanceof ProviderError ? (error.retryAt ?? 0) : 0,
          ),
        );
    const result =
      status === 429
        ? "rate-limited"
        : unavailable
          ? "unavailable"
          : status === 401
            ? "reauthentication-required"
            : "failed";
    await context.write(async (client) => {
      await client.query(
        "UPDATE occupancy.studios SET last_result=$1,failures=failures+1,next_run=$2 WHERE id=$3",
        [result, next, studio.id],
      );
      if (status === 429)
        await client.query(
          "UPDATE integrations.connections SET retry_at=$1 WHERE id='mysports'",
          [next],
        );
    });
    return { state: "failed", error: result };
  }
}
export const mysportsLifecycle: LifecycleAdapter<
  { studio: Studio; auth: Credentials },
  { studioId: number }
> = {
  id: "mysports",
  async execute(context, { studio, auth }) {
    return {
      ...(await collect(context, studio, auth)),
      result: { studioId: studio.id },
    };
  },
};
function runDue(trigger: "scheduled" | "manual" = "scheduled") {
  running ??= (async () => {
    const work: { studio?: Studio } = {};
    const claim = await inTransaction(postgresPool(), (client) =>
      claimConnectionRun(client, null, "mysports", {
        trigger,
        leaseMs: 300000,
        blockedStates: ["reauthentication-required"],
        beforeStart: async (row) => {
          if (!credentials(row.credential_secret)) return false;
          work.studio = await claimStudio(Date.now());
          return !!work.studio;
        },
      }),
    );
    const studio = work.studio;
    if (claim.kind !== "claimed" || !studio) return;
    const auth = credentials(claim.row.credential_secret);
    // beforeStart validated the same locked credential row.
    if (!auth) throw new Error("Missing provider credentials.");
    await executeClaimed(
      mysportsLifecycle,
      { user: null, runId: claim.runId, trigger },
      { studio, auth },
    );
  })().finally(() => {
    running = undefined;
  });
  return running;
}
export function startOccupancyScheduler() {
  return startPoller({
    intervalMs: 30_000,
    immediate: true,
    errorMessage: "Gym occupancy scheduler failed.",
    poll: () => runDue(),
    drain: async () => {
      await running;
    },
  });
}
async function resetStudioSchedules() {
  await postgresConnection().query(
    "UPDATE occupancy.studios SET next_run=to_timestamp(0),forecast_due=to_timestamp(0) WHERE enabled",
  );
}
export async function saveCredentials(auth: Credentials | null) {
  await inTransaction(postgresPool(), async (client) => {
    await client.query(
      "INSERT INTO integrations.connections(provider,retry_at) VALUES('mysports',to_timestamp(0)) ON CONFLICT DO NOTHING",
    );
    await assertConnectionIdle(client, "mysports");
    const secret = auth
      ? seal(connectionScope, credentialField, JSON.stringify(auth))
      : null;
    await client.query(
      "UPDATE integrations.connections SET credential_secret=$1,session_secret=NULL,state='disconnected',retry_at=to_timestamp(0) WHERE id='mysports'",
      [secret],
    );
    await resetStudioSchedules();
  });
}
export async function reauthenticate() {
  await inTransaction(postgresPool(), async (client) => {
    await assertConnectionIdle(client, "mysports");
    const state = await connection();
    if (!credentials(state.credential_secret))
      throw new HttpError(409, "Save the GYMPOD credentials first.");
    if (state.retry_at > Date.now())
      throw new HttpError(429, "Wait until the current retry window ends.");
    if (!(await studios()).some((studio) => studio.enabled))
      throw new HttpError(409, "Enable an authorized gym first.");
    await client.query(
      "UPDATE integrations.connections SET session_secret=NULL,state='disconnected',retry_at=to_timestamp(0) WHERE id='mysports'",
    );
    await resetStudioSchedules();
  });
  await runDue("manual");
}
export const studioConfig = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{1,60}$/),
  externalId: z.string().regex(/^\d{1,20}$/),
  name: z.string().trim().min(1).max(100),
  timeZone: z
    .string()
    .max(80)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }),
  enabled: z.boolean(),
  shared: z.boolean(),
});

const directoryStudio = z.object({
  id: z
    .union([
      z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      studioConfig.shape.externalId,
    ])
    .transform(String),
  name: studioConfig.shape.name,
  zoneId: studioConfig.shape.timeZone,
  address: z.object({ city: z.string().trim().max(100).nullish() }).nullish(),
});

export async function publicDirectory() {
  try {
    const response = await new MySports({}).publicStudios();
    if (!Array.isArray(response)) throw new ProviderError(502);
    const unique = new Map<
      string,
      {
        tenant: string;
        externalId: string;
        name: string;
        timeZone: string;
        city: string;
      }
    >();
    for (const raw of response) {
      const studio = directoryStudio.safeParse(raw);
      if (!studio.success) continue;
      const { id, name, zoneId, address } = studio.data;
      unique.set(id, {
        tenant: directoryTenant,
        externalId: id,
        name,
        timeZone: zoneId,
        city: address?.city ?? "",
      });
    }
    if (response.length && !unique.size) throw new ProviderError(502);
    return {
      studios: [...unique.values()].sort((a, b) =>
        a.name.localeCompare(b.name, "de"),
      ),
    };
  } catch {
    throw new HttpError(502, "Could not load the GYMPOD studio directory.");
  }
}

export async function adminOverview() {
  const [state, available] = await Promise.all([connection(), studios()]);
  const configured = !!credentials(state.credential_secret);
  return {
    connection: {
      configured,
      status: configured ? state.state : "not-configured",
      lastSuccessfulSync: state.last_success,
      retryAt: state.retry_at || null,
    },
    studios: available.map((studio) => ({
      id: studio.id,
      tenant: studio.tenant,
      externalId: studio.external_id,
      name: studio.name,
      timeZone: studio.time_zone,
      enabled: !!studio.enabled,
      shared: !!studio.shared,
      lastSuccessfulSync: studio.last_success,
      lastResult: studio.last_result,
    })),
  };
}
