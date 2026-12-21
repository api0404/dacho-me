import { postgresConnection, postgresPool } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { NotionClient, NotionThrottle } from "./remote.js";
import { refreshConnectedNotion } from "./oauth.js";
// Keep independent capacity for inbox processing and connection management.
type Lane = "management" | "command";
const active = { management: 0, command: 0 };

export async function notionLock<T>(
  user: string,
  action: () => Promise<T>,
  lane: Lane = "management",
): Promise<T> {
  const ordinary = active.management;
  if (lane === "command" ? active.command >= 2 : ordinary >= 2)
    throw new HttpError(409, "Notion operations are busy. Retry shortly.");
  active[lane]++;
  try {
    const client = await postgresPool().connect();
    const guard = "notion:" + user;
    const locks: Array<{ key: string; shared: boolean }> = [];
    let releaseError: Error | undefined;
    async function acquire(key: string, shared: boolean) {
      const mode = shared ? "_shared" : "";
      const result = await client.query<{ locked: boolean }>(
        `SELECT pg_try_advisory_lock${mode}(hashtextextended($1,0)) AS locked`,
        [key],
      );
      if (!result.rows[0].locked)
        throw new HttpError(
          409,
          "A Notion operation is running. Retry shortly.",
        );
      locks.push({ key, shared });
    }
    try {
      // Connection, permissions and provisioning changes use exclusive access.
      await acquire(guard, lane !== "management");
      if (lane !== "management") await acquire(guard + ":" + lane, false);
      return await withAccountWrite(user, action);
    } finally {
      try {
        for (const { key, shared } of locks.reverse()) {
          const mode = shared ? "_shared" : "";
          await client.query(
            `SELECT pg_advisory_unlock${mode}(hashtextextended($1,0))`,
            [key],
          );
        }
      } catch (error) {
        releaseError =
          error instanceof Error
            ? error
            : new Error("Notion lock release failed.");
      } finally {
        client.release(releaseError);
      }
    }
  } finally {
    active[lane]--;
  }
}

type RequestBudget = { next: number };
const budgets = new Map<string, RequestBudget>();

function requestBudget(user: string) {
  const now = Date.now();
  // Retain idle budgets only while they can affect a request.
  for (const [key, value] of budgets) {
    if (key !== user && value.next < now - 60_000) budgets.delete(key);
  }
  let budget = budgets.get(user);
  if (!budget) budgets.set(user, (budget = { next: 0 }));
  return budget;
}

export async function notionClientFor(user: string, token: string) {
  const db = postgresConnection();
  async function checkCooldown() {
    const {
      rows: [state],
    } = await db.query<{ wait: number | null }>(
      `
      SELECT ceil(extract(epoch FROM retry_not_before-now()))::integer AS wait
      FROM core.notion_connections WHERE user_id=$1
    `,
      [user],
    );
    if (state?.wait && state.wait > 0) throw new NotionThrottle(state.wait);
  }
  await checkCooldown();
  const budget = requestBudget(user);
  let activeToken = token;
  const authorizedFetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", "Bearer " + activeToken);
    const response = await fetch(
      input,
      activeToken === token ? init : { ...init, headers },
    );
    if (response.status !== 401) return response;
    const refreshed = await refreshConnectedNotion(user, activeToken);
    if (!refreshed) return response;
    await response.body?.cancel().catch(() => undefined);
    activeToken = refreshed;
    headers.set("Authorization", "Bearer " + activeToken);
    // The initial request was explicitly rejected, not an ambiguous remote write.
    return fetch(input, {
      ...init,
      headers,
      signal: AbortSignal.timeout(15000),
    });
  };
  return new NotionClient(
    token,
    authorizedFetch,
    async (seconds) => {
      await db.query(
        `UPDATE core.notion_connections SET retry_not_before=greatest(retry_not_before, now()+make_interval(secs=>$2))
      WHERE user_id=$1`,
        [user, seconds],
      );
    },
    async () => {
      const now = Date.now(),
        next = Math.max(now, budget.next);
      budget.next = next + 350;
      if (next > now)
        await new Promise((resolve) => setTimeout(resolve, next - now));
      await checkCooldown();
    },
  );
}
