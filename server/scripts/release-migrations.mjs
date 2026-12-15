import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { MigrationError, migratePostgres } from "./postgres-migrations.mjs";

const run = promisify(execFile);
class ReleaseError extends Error {}
const identifier = value => '"' + value.replaceAll('"', '""') + '"';
const qualified = ({ schema, name }) => identifier(schema) + "." + identifier(name);
// The migration ledger is never writable by the runtime role. The retired
// manifest is operator-only. Other newly created application relations follow
// the existing app policy: tenant authorization is in the application.
const excluded = new Set(["identity.schema_migrations", "core.notion_retired_databases"]);
// Repair grants for the pending Journal/Notion rollout if an operator already
// applied its SQL manually. Do not blanket-grant historical or unrelated tables.
const rolloutTables = new Set([
  "journal.entries", "journal.references", "journal.metrics", "journal.values",
  "journal.defaults", "journal.rules", "journal.occurrences", "journal.domain_events",
  "core.notion_command_attempts", "core.notion_native_attempts",
]);
async function relations(client) {
  const { rows } = await client.query(`
    SELECT c.oid::text AS oid,n.nspname AS schema,c.relname AS name,c.relkind AS kind,
      pg_get_userbyid(c.relowner)=current_user AS owned,
      (SELECT n2.nspname||'.'||t.relname FROM pg_depend d
       JOIN pg_class t ON t.oid=d.refobjid JOIN pg_namespace n2 ON n2.oid=t.relnamespace
       WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.refclassid='pg_class'::regclass
         AND d.refobjsubid>0 AND d.deptype IN ('a','i') LIMIT 1) AS parent_table
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema','public')
      AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m','S')
    ORDER BY n.nspname,c.relname`);
  return rows;
}
async function assertRoles(client, runtimeRole) {
  const { rows: [role] } = await client.query(`
    SELECT current_user AS migrator,current_database() AS database,
      m.rolsuper AS migrator_super,r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolbypassrls,
      pg_has_role(r.oid,m.oid,'MEMBER') AS can_migrate
    FROM pg_roles m JOIN pg_roles r ON r.rolname=$1 WHERE m.rolname=current_user`, [runtimeRole]);
  if (!role || role.migrator === runtimeRole || role.migrator_super || role.rolsuper ||
      role.rolcreaterole || role.rolcreatedb || role.rolbypassrls || role.can_migrate)
    throw new ReleaseError("Use a separate non-superuser migration role and a restricted runtime role.");
  return role.database;
}
async function checkLedger(client, role) {
  const { rows: [access] } = await client.query(`
    SELECT has_table_privilege($1,'identity.schema_migrations','SELECT') AS readable,
      has_table_privilege($1,'identity.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS writable`, [role]);
  if (!access.readable || access.writable)
    throw new ReleaseError("Runtime must have read-only access to the migration ledger.");
}
export async function grantRuntimeAccess(client, before, runtimeRole) {
  const after = await relations(client);
  const known = new Set(before.map(row => row.oid));
  const targets = after.filter(row => row.owned &&
    !excluded.has(row.schema + "." + row.name) && !excluded.has(row.parent_table) &&
    (!known.has(row.oid) || rolloutTables.has(row.schema + "." + row.name) || rolloutTables.has(row.parent_table)));
  const role = identifier(runtimeRole);
  const schemas = [...new Set(targets.map(row => row.schema))];
  for (const schema of schemas) {
    await client.query("GRANT USAGE ON SCHEMA " + identifier(schema) + " TO " + role);
    const { rows: [access] } = await client.query("SELECT has_schema_privilege($1,$2,'CREATE') AS can_create", [runtimeRole,schema]);
    if (access.can_create) throw new ReleaseError("Runtime role must not have CREATE on application schemas.");
  }
  for (const row of targets) {
    const object = row.kind === "S" ? "SEQUENCE" : "TABLE";
    const privileges = row.kind === "S" ? "USAGE, SELECT" : ["v","m"].includes(row.kind) ? "SELECT" : "SELECT, INSERT, UPDATE, DELETE";
    await client.query("GRANT " + privileges + " ON " + object + " " + qualified(row) + " TO " + role);
  }
  await checkLedger(client,runtimeRole);
}
async function backup(connection, database, root) {
  // Derive libpq settings from the same parsed socket connection. Keep the
  // password out of process arguments and never print subprocess output.
  const parameters = new pg.Client({ connectionString: connection }).connectionParameters;
  if (!parameters.host.startsWith("/") || parameters.database !== database)
    throw new ReleaseError("Production migration connection must use the local PostgreSQL socket.");
  const directory = await mkdtemp(join(root,"pre-migration-"));
  const file = join(directory,"database.dump");
  const env = {
    PATH:"/usr/bin:/bin", LC_ALL:"C", PGHOST:parameters.host, PGPORT:String(parameters.port),
    PGUSER:parameters.user, PGDATABASE:database, ...(parameters.password ? {PGPASSWORD:parameters.password} : {}),
  };
  try {
    await run("/usr/bin/pg_dump", ["--format=custom","--no-owner","--no-acl","--no-password","--file",file],
      {env,timeout:240000,maxBuffer:1024*1024});
    if (!(await stat(file)).size) throw new Error("Empty dump.");
    await run("/usr/bin/pg_restore", ["--list",file], {env,timeout:30000,maxBuffer:16*1024*1024});
  } catch {
    await rm(directory,{recursive:true,force:true});
    throw new ReleaseError("Pre-migration backup or archive validation failed. Check dump privileges, PostgreSQL client tools and backup disk space.");
  }
  console.log("Verified local pre-migration PostgreSQL dump: " + file);
}
function localClient(connection, runtime) {
  if (!/^postgres(?:ql)?:\/\//i.test(connection ?? "")) throw new ReleaseError("config");
  let client;
  try {
    client = new pg.Client({
      connectionString: connection, connectionTimeoutMillis: 5000,
      ...(runtime ? { options: "-c search_path=identity", query_timeout: 5000 } : {}),
    });
  } catch {
    throw new ReleaseError("config");
  }
  const { host } = client.connectionParameters;
  if (!host.startsWith("/") && !(runtime && ["localhost", "127.0.0.1", "::1"].includes(host)))
    throw new ReleaseError("transport");
  return client;
}

export async function witnessRuntimeTarget(connection, useTarget) {
  const client = localClient(connection, true);
  const keys = [randomInt(2**31), randomInt(2**31)];
  // Avoid an unhandled idle client error while the caller verifies the witness.
  client.on("error", () => {});
  try {
    await client.connect();
    const { rows: [target] } = await client.query(`
      SELECT current_database() AS database, current_user AS role, pg_backend_pid() AS pid,
             pg_try_advisory_lock($1::int, $2::int) AS locked`, keys);
    if (!target.locked) throw new ReleaseError("connect");
    await useTarget({ database: target.database, role: target.role, pid: target.pid, keys });
  } finally {
    await client.end();
  }
}

async function verifyRuntimeTarget(client, {database, pid, keys}) {
  // Session advisory locks are database-local. The random key proves that this
  // connection sees the exact live witness, across socket and TCP transports.
  const { rows: [result] } = await client.query(`
    SELECT current_database() = $1 AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_locks
      WHERE locktype = 'advisory' AND granted AND mode = 'ExclusiveLock'
        AND database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
        AND pid = $2 AND classid = $3::oid AND objid = $4::oid AND objsubid = 2
    ) AS matches`, [database, pid, ...keys]);
  if (!result.matches)
    throw new ReleaseError("Migration database or cluster does not match the live service, or the runtime probe disconnected. Check both local targets.");
}
export async function releaseMigrations(connection, runtimeRole, backupRoot, expectedTarget, { allowPending = true } = {}) {
  if (!connection || !backupRoot || !expectedTarget?.role || !expectedTarget?.database ||
      !Number.isInteger(expectedTarget.pid) || expectedTarget.keys?.length !== 2)
    throw new ReleaseError("Migration DATABASE_URL, verified runtime target and StateDirectory are required.");
  if (runtimeRole && runtimeRole !== expectedTarget.role)
    throw new ReleaseError("Configured runtime role does not match the live service.");
  runtimeRole=expectedTarget.role;
  try {
    localClient(connection, false);
  } catch (error) {
    if (!(error instanceof ReleaseError)) throw error;
    throw new ReleaseError("Check DATABASE_URL in /etc/dacho-me-migrate.env. It must use a local PostgreSQL socket.");
  }
  const pool = new pg.Pool({connectionString:connection,connectionTimeoutMillis:5000});
  let before;
  try {
    return await migratePostgres(pool,{
      requireExisting:true,
      beforeHistory:client=>verifyRuntimeTarget(client,expectedTarget),
      beforePending:async(client,pending)=>{
        await verifyRuntimeTarget(client,expectedTarget);
        const database=await assertRoles(client,runtimeRole);
        await checkLedger(client,runtimeRole);
        before=await relations(client);
        if(pending.length && !allowPending) throw new ReleaseError("Pending migrations require a maintenance release.");
        if(pending.length){
          console.log("Pending migrations: "+pending.map(m=>m.name).join(", "));
          await backup(connection,database,backupRoot);
        }
      },
      afterPending:async(client)=>grantRuntimeAccess(client,before,runtimeRole),
    });
  } finally { await pool.end(); }
}
async function runtimeProbe() {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const eof = new Promise(resolve => input.once("close", resolve));
  try {
    const env = JSON.parse(await new Promise(resolve => input.once("line", resolve)));
    Object.assign(process.env, env);
    await witnessRuntimeTarget(env.DATABASE_URL, async target => {
      console.log(JSON.stringify(target));
      await eof;
    });
  } catch (error) {
    const reason = error instanceof ReleaseError ? error.message :
      ["28000", "28P01"].includes(error?.code) ? "auth" : "connect";
    console.log(JSON.stringify({ error: reason }));
    process.exitCode = 1;
  } finally {
    input.close();
  }
}

if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv[2]==="--runtime-target-v2"){
      await runtimeProbe();
    }else if(process.argv[2]==="--migrate-v2"){
      const expected=JSON.parse(process.env.DACHO_MIGRATION_EXPECTED_TARGET??"null");
      const applied=await releaseMigrations(process.env.DATABASE_URL,process.env.DACHO_MIGRATION_RUNTIME_ROLE,process.env.STATE_DIRECTORY,expected,{allowPending:process.env.DACHO_RELEASE_ALLOW_PENDING==="true"});
      console.log(applied.length ? "Applied PostgreSQL migrations: "+applied.join(", ") : "PostgreSQL schema is up to date.");
    }else{
      throw new ReleaseError("Incompatible release helper. Install migration deployment helper protocol 2 on the VPS.");
    }
  }catch(error){
    // Avoid logging SQL data, connection strings or credential-bearing errors.
    let diagnostic = "Check migration role credentials, PostgreSQL availability and the server journal.";
    if (error instanceof ReleaseError || error instanceof MigrationError) diagnostic = error.message;
    else if (/^(?:[0-9A-Z]{5}|E[A-Z]{5,15})$/.test(error?.code ?? "")) diagnostic += ` Error code: ${error.code}.`;
    console.error("Production migration failed:", diagnostic);
    process.exitCode=1;
  }
}
