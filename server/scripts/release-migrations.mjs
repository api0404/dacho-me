import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migratePostgres } from "./postgres-migrations.mjs";

const run = promisify(execFile);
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
    throw new Error("Use a separate non-superuser migration role and a restricted runtime role.");
  return role.database;
}
async function checkLedger(client, role) {
  const { rows: [access] } = await client.query(`
    SELECT has_table_privilege($1,'identity.schema_migrations','SELECT') AS readable,
      has_table_privilege($1,'identity.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS writable`, [role]);
  if (!access.readable || access.writable)
    throw new Error("Runtime must have read-only access to the migration ledger.");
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
    if (access.can_create) throw new Error("Runtime role must not have CREATE on application schemas.");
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
    throw new Error("Production migration connection must use the local PostgreSQL socket.");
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
    throw new Error("Pre-migration backup or archive validation failed; no migration applied.");
  }
  console.log("Verified local pre-migration PostgreSQL dump: " + file);
}
async function socketTarget(connection) {
  if (!connection) throw new Error("DATABASE_URL is required.");
  const parameters = new pg.Client({connectionString:connection}).connectionParameters;
  if (!parameters.host.startsWith("/")) throw new Error("Only a local PostgreSQL socket is allowed.");
  return {socket:await realpath(parameters.host),port:String(parameters.port)};
}
export async function runtimeTarget(connection) {
  const target=await socketTarget(connection);
  const pool=new pg.Pool({connectionString:connection,connectionTimeoutMillis:5000});
  try {
    const {rows:[row]}=await pool.query("SELECT current_database() AS database,current_user AS role");
    return {...target,...row};
  } finally { await pool.end(); }
}
export async function releaseMigrations(connection, runtimeRole, backupRoot, expectedTarget) {
  if (!connection || !backupRoot || !expectedTarget?.role || !expectedTarget?.database)
    throw new Error("Migration DATABASE_URL, verified runtime target and StateDirectory are required.");
  if (runtimeRole && runtimeRole !== expectedTarget.role)
    throw new Error("Configured runtime role does not match the live service.");
  runtimeRole=expectedTarget.role;
  const target=await socketTarget(connection);
  if (target.socket!==expectedTarget.socket || target.port!==expectedTarget.port)
    throw new Error("Migration socket or port does not match the live service.");
  const pool = new pg.Pool({connectionString:connection,connectionTimeoutMillis:5000});
  let before;
  try {
    return await migratePostgres(pool,{
      requireExisting:true,
      beforePending:async(client,pending)=>{
        const database=await assertRoles(client,runtimeRole);
        if(database!==expectedTarget.database)throw new Error("Migration database does not match the live service.");
        await checkLedger(client,runtimeRole);
        before=await relations(client);
        if(pending.length){
          console.log("Pending migrations: "+pending.map(m=>m.name).join(", "));
          await backup(connection,database,backupRoot);
        }
      },
      afterPending:async(client)=>grantRuntimeAccess(client,before,runtimeRole),
    });
  } finally { await pool.end(); }
}
if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv[2]==="--runtime-target"){
      console.log(JSON.stringify(await runtimeTarget(process.env.DATABASE_URL)));
    }else{
      const expected=JSON.parse(process.env.DACHO_MIGRATION_EXPECTED_TARGET??"null");
      const applied=await releaseMigrations(process.env.DATABASE_URL,process.env.DACHO_MIGRATION_RUNTIME_ROLE,process.env.STATE_DIRECTORY,expected);
      console.log(applied.length ? "Applied PostgreSQL migrations: "+applied.join(", ") : "PostgreSQL schema is up to date.");
    }
  }catch(error){
    // Avoid logging SQL data, connection strings or credential-bearing errors.
    console.error("Production migration failed:", error?.code ?? (error instanceof Error && !error.message.includes("://") ? error.message : "unknown error"));
    process.exitCode=1;
  }
}
