import { AsyncLocalStorage } from "node:async_hooks";
import pg, { type Pool, type PoolClient } from "pg";

export function createPostgresPool(connectionString: string) {
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5_000,
    options: "-c search_path=identity",
  });
  // An "error" event without a listener ends the process. Listen on every
  // client, because the pool stops listening while a client is checked out.
  pool.on("connect", (client) => {
    client.on("error", (error: Error & { code?: string }) => {
      console.error("PostgreSQL connection lost:", error.code ?? error.message);
    });
  });
  // The pool repeats the error of an idle client after discarding it.
  pool.on("error", () => {});
  return pool;
}

type Transaction = { pool: Pool; client: PoolClient; finished: boolean };
const transaction = new AsyncLocalStorage<Transaction>();
// Work started inside a transaction but not awaited can outlive it. Its client
// then belongs to somebody else, so such work must use the pool again.
function activeTransaction() {
  const active = transaction.getStore();
  return active?.finished ? undefined : active;
}
let runtimePool: Pool | undefined;

export function postgresPool() {
  return (runtimePool ??= createPostgresPool(process.env.DATABASE_URL ?? ""));
}

export async function closePostgres() {
  const pool = runtimePool;
  runtimePool = undefined;
  await pool?.end();
}

export function postgresConnection(pool = postgresPool()): Pool | PoolClient {
  const active = activeTransaction();
  return active?.pool === pool ? active.client : pool;
}

export async function inTransaction<T>(
  pool: Pool,
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const existing = activeTransaction();
  if (existing?.pool === pool) return action(existing.client);
  const client = await pool.connect();
  const current: Transaction = { pool, client, finished: false };
  let releaseError: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await transaction.run(current, () => action(client));
    current.finished = true;
    await client.query("COMMIT");
    return result;
  } catch (error) {
    current.finished = true;
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      releaseError =
        rollbackError instanceof Error
          ? rollbackError
          : new Error("PostgreSQL rollback failed.");
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

// A batch can report an item failure and continue inside an outer transaction.
export async function inSavepoint<T>(action: () => Promise<T>): Promise<T> {
  const active = activeTransaction();
  if (!active) return action();
  const { client } = active;
  await client.query("SAVEPOINT batch_item");
  try {
    return await action();
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT batch_item");
    throw error;
  } finally {
    await client.query("RELEASE SAVEPOINT batch_item");
  }
}
