import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";

const directory = new URL("../migrations/", import.meta.url);
export class MigrationError extends Error {}

async function migrationFiles() {
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  const versions = new Set();
  return Promise.all(names.map(async name => {
    const version = /^([0-9]{4})-[a-z0-9-]+\.sql$/.exec(name)?.[1];
    if (!version || versions.has(version)) throw new MigrationError("Invalid or duplicate packaged PostgreSQL migration version.");
    versions.add(version);
    const sql = await readFile(new URL(name, directory), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    return { name, version, sql, checksum };
  }));
}

export const migrationLock = "dacho-me-migrations";

export async function migratePostgres(pool, { requireExisting = false, beforeHistory, beforePending, afterPending } = {}) {
  const migrations = await migrationFiles();
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query("BEGIN");
    if (beforeHistory) await beforeHistory(client);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    if (requireExisting) {
      const { rows } = await client.query("SELECT to_regclass('identity.schema_migrations') IS NOT NULL AS ready");
      if (!rows[0].ready) throw new MigrationError("Production migration ledger is missing; refusing to initialize a database.");
    } else {
      await client.query("CREATE SCHEMA IF NOT EXISTS identity");
      await client.query(`
        CREATE TABLE IF NOT EXISTS identity.schema_migrations (
          version text PRIMARY KEY,
          name text NOT NULL,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
    }
    await client.query("SET LOCAL search_path TO identity");
    const { rows } = await client.query("SELECT version, name, checksum FROM identity.schema_migrations ORDER BY version");
    for (const [index, row] of rows.entries()) {
      const expected = migrations[index];
      if (!expected || expected.version !== row.version || expected.name !== row.name || expected.checksum !== row.checksum) {
        throw new MigrationError(`Applied PostgreSQL migration differs from repository history at position ${index + 1}.`);
      }
    }
    if (requireExisting && !rows.length) throw new MigrationError("Production migration ledger is empty.");
    const pending = migrations.slice(rows.length);
    if (beforePending) await beforePending(client, pending);
    for (const migration of pending) {
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO identity.schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
          [migration.version, migration.name, migration.checksum]);
      } catch (error) {
        if (!requireExisting) throw error;
        const code = /^[0-9A-Z]{5}$/.test(error?.code ?? "") ? ` (SQLSTATE ${error.code})` : "";
        throw new MigrationError(`Migration ${migration.name} failed${code}; inspect the migration before retrying.`, { cause: error });
      }
    }
    if (afterPending) await afterPending(client, pending);
    await client.query("COMMIT");
    return pending.map(migration => migration.name);
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL for the PostgreSQL migration target.");
  const pool = new pg.Pool({ connectionString });
  try {
    const applied = await migratePostgres(pool);
    console.log(applied.length ? `Applied PostgreSQL migrations: ${applied.join(", ")}` : "PostgreSQL schema is up to date.");
  } finally {
    await pool.end();
  }
}
