import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migratePostgres } from "../postgres-migrations.mjs";

export async function disposablePostgres({ migrate = true } = {}) {
  const connectionString = process.env.DACHO_TEST_POSTGRES_URL;
  if (!connectionString) throw new Error("Set DACHO_TEST_POSTGRES_URL to a disposable PostgreSQL test cluster.");

  const database = "dacho_fixture_" + randomBytes(8).toString("hex");
  const url = new URL(connectionString);
  url.pathname = "/" + database;
  url.searchParams.set("options", "-c search_path=identity");

  const { closePostgres, createPostgresPool } = await import("../../dist/src/shared/postgres.js");
  // Use one database per test process because the app reads configuration at import time.
  const directory = await mkdtemp(join(tmpdir(), "dacho-postgres-fixture-"));
  const previous = {};
  for (const [name, value] of Object.entries({
    DATABASE_URL: url.href,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    EMAIL_TRANSPORT: "test",
    ADMIN_EMAIL: "",
    UPLOAD_DIR: join(directory, "uploads"),
  })) {
    previous[name] = process.env[name];
    process.env[name] = value;
  }

  const setup = new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 });
  const pool = createPostgresPool(url.href);
  let created = false;
  let app;
  async function close() {
    try {
      await app?.close();
    } finally {
      try {
        await closePostgres();
        await pool.end();
        if (created) await setup.query(`DROP DATABASE "${database}"`);
      } finally {
        await setup.end();
        await rm(directory, { recursive: true, force: true });
        for (const [name, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      }
    }
  }

  try {
    await mkdir(process.env.UPLOAD_DIR);
    await mkdir(join(directory, "pending"));
    await setup.query(`CREATE DATABASE "${database}"`);
    created = true;
    if (migrate) await migratePostgres(pool);
    return {
      pool, directory, close, url,
      async startApp() {
        const { buildApp } = await import("../../dist/src/app.js");
        app ??= await buildApp();
        return app;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
