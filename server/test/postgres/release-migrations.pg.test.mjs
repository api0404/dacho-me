import assert from "node:assert/strict";
import { mkdir, readdir } from "node:fs/promises";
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
  const fixture=await disposablePostgres();
  t.after(()=>fixture.close());
  const {pool,url,directory}=fixture;
  const role=process.env.DACHO_TEST_RELEASE_RUNTIME_ROLE;
  assert.match(role,/^[a-z_][a-z0-9_]*$/);
  await pool.query('GRANT USAGE ON SCHEMA identity TO "'+role+'"');
  await pool.query('GRANT SELECT ON identity.schema_migrations TO "'+role+'"');
  // Recreate the actual production transition from 0024 to 0025.
  await pool.query("DROP TABLE core.notion_native_attempts");
  await pool.query("ALTER TABLE core.notion_command_attempts DROP COLUMN server_version, DROP COLUMN cleanup_checked_at");
  await pool.query("DELETE FROM identity.schema_migrations WHERE version='0025'");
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
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM identity.schema_migrations WHERE version='0025'")).rows[0].count,0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema='core' AND table_name='notion_command_attempts' AND column_name='server_version'")).rows[0].count,0);
    await pool.query("DROP TABLE core.notion_native_attempts");
    assert.deepEqual(await releaseMigrations(url.href,role,backupRoot,target),["0025-notion-diagnostic-detail.sql"]);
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
