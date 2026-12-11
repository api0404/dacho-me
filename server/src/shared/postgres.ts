import { AsyncLocalStorage } from "node:async_hooks";
import pg, { type Pool, type PoolClient } from "pg";

export function createPostgresPool(connectionString: string) {
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  return new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5_000,
    options: "-c search_path=identity",
  });
}

const transaction = new AsyncLocalStorage<{ pool: Pool; client: PoolClient }>();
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
  const active = transaction.getStore();
  return active?.pool === pool ? active.client : pool;
}

export async function inTransaction<T>(
  pool: Pool,
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const existing = transaction.getStore();
  if (existing?.pool === pool) return action(existing.client);
  const client = await pool.connect();
  let releaseError: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await transaction.run({ pool, client }, () =>
      action(client),
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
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
  const active = transaction.getStore();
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
