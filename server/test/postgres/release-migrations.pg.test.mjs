import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { releaseMigrations, witnessRuntimeTarget } from "../../scripts/release-migrations.mjs";

test("runtime preflight rejects absent and nonlocal configuration", async () => {
  const unexpected = () => assert.fail("runtime target must not be used");
  await assert.rejects(witnessRuntimeTarget(undefined,unexpected),/config/);
  await assert.rejects(witnessRuntimeTarget("postgresql://db.example.invalid/db",unexpected),/transport/);
});

test("production migration verifies target, preserves ledger, takes backup and grants runtime access", {
  skip: !process.env.DACHO_TEST_RELEASE_RUNTIME_ROLE,
}, async t=>{
  const fixture=await disposablePostgres({ migrate:false });
  t.after(()=>fixture.close());
  const {pool,url,directory}=fixture;
  const role=process.env.DACHO_TEST_RELEASE_RUNTIME_ROLE;
  assert.match(role,/^[a-z_][a-z0-9_]*$/);
  // Build the historical production state directly instead of undoing the
  // latest migrations. Future migrations must remain pending as well.
  const migrationsDir = new URL("../../migrations/", import.meta.url);
  const names = (await readdir(migrationsDir)).filter(name => /^\d{4}-[a-z0-9-]+\.sql$/.test(name)).sort();
  const baseline = names.filter(name => name.slice(0,4) <= "0024");
  const pending = names.filter(name => name.slice(0,4) > "0024");
  assert.equal(pending[0],"0025-notion-diagnostic-detail.sql");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA IF NOT EXISTS identity");
    await client.query("CREATE TABLE identity.schema_migrations (version text PRIMARY KEY, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    await client.query("SET LOCAL search_path TO identity");
    for (const name of baseline) {
      const sql = await readFile(new URL(name,migrationsDir),"utf8");
      await client.query(sql);
      await client.query("INSERT INTO identity.schema_migrations(version,name,checksum) VALUES($1,$2,$3)",[name.slice(0,4),name,createHash("sha256").update(sql).digest("hex")]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await pool.query('GRANT USAGE ON SCHEMA identity TO "'+role+'"');
  await pool.query('GRANT SELECT ON identity.schema_migrations TO "'+role+'"');
  const backupRoot=join(directory,"release-backups");
  await mkdir(backupRoot,{mode:0o700});
  const password=process.env.DACHO_TEST_RELEASE_RUNTIME_PASSWORD;
  assert.ok(password, "Set the fixture runtime role's test password.");
  const runtime=new URL(url);
  runtime.username=role;
  runtime.password=password;
  runtime.searchParams.delete("host");
  runtime.hostname="127.0.0.1";
  runtime.port=url.searchParams.get("port") || url.port || "5432";
  runtime.searchParams.delete("port");
  let expiredTarget;
  await witnessRuntimeTarget(runtime.href,async target=>{
    assert.equal(target.role,role);
    assert.equal(target.database,decodeURIComponent(url.pathname.slice(1)));
    expiredTarget=target;
    await assert.rejects(releaseMigrations(url.href,role,backupRoot,{...target,database:"wrong_database"}),/does not match/);
    await assert.rejects(releaseMigrations(url.href,role,backupRoot,{...target,keys:[target.keys[0]^1,target.keys[1]]}),/does not match/);
    assert.deepEqual(await readdir(backupRoot),[]);
    assert.equal((await pool.query("SELECT to_regclass('core.notion_native_attempts') AS relation")).rows[0].relation,null);

    // Fail after the first DDL statement and verify both that statement and the
    // ledger are rolled back, with the pre-migration archive retained.
    await pool.query("CREATE TABLE core.notion_native_attempts (placeholder int)");
    await assert.rejects(releaseMigrations(url.href,role,backupRoot,target),/0025-notion-diagnostic-detail\.sql failed \(SQLSTATE 42P07\)/);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM identity.schema_migrations WHERE version>'0024'")).rows[0].count,0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema='core' AND table_name='notion_command_attempts' AND column_name='server_version'")).rows[0].count,0);
    await pool.query("DROP TABLE core.notion_native_attempts");
    assert.deepEqual(await releaseMigrations(url.href,role,backupRoot,target),pending);
    assert.deepEqual((await pool.query("SELECT name FROM identity.schema_migrations ORDER BY version")).rows.map(row=>row.name),names);
    const backups=await readdir(backupRoot);
    assert.equal(backups.length,2);
    for(const backup of backups) assert.deepEqual(await readdir(join(backupRoot,backup)),["database.dump"]);
    const {rows:[access]}=await pool.query(`
      SELECT has_schema_privilege($1,'core','USAGE') AS usage,
        has_schema_privilege($1,'core','CREATE') AS create,
        has_table_privilege($1,'core.notion_native_attempts','INSERT') AS insert,
        has_table_privilege($1,'core.notion_native_attempts','DELETE') AS delete,
        has_sequence_privilege($1,'core.notion_native_attempts_id_seq','USAGE') AS sequence,
        has_table_privilege($1,'identity.schema_migrations','UPDATE') AS ledger_write,
        has_table_privilege($1,'core.notion_retired_databases','SELECT') AS retired_read
    `,[role]);
    assert.deepEqual(access,{usage:true,create:false,insert:true,delete:true,sequence:true,ledger_write:false,retired_read:false});
    assert.deepEqual(await releaseMigrations(url.href,role,backupRoot,target),[]);
    assert.deepEqual(await readdir(backupRoot),backups);
  });
  await assert.rejects(releaseMigrations(url.href,role,backupRoot,expiredTarget),/runtime probe disconnected/);
  await witnessRuntimeTarget(url.href,async target=>assert.equal(target.database,expiredTarget.database));
});
