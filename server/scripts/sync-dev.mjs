import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { inTransaction } from "../src/shared/postgres.ts";
import { hashPassword } from "../src/shared/security.ts";
import { demoUser, devDatabase, ensureDemoAccount, startDevPostgres, syncedDatabase } from "./dev-database.mjs";
import { migratePostgres } from "./postgres-migrations.mjs";

// Parents precede children. Keep credential, identity, job and upload tables
// outside the export. Production IDs remain meaningful in the separate database.
const tables = [
  "body.settings",
  "body.weight_entries",
  "body.measurement_fields",
  "body.measurement_sessions",
  "body.measurement_values",
  "goals.milestones",
  "goals.goals",
  "goals.definition_history",
  "activity.settings",
  "activity.hourly_observations",
  "training.plan_slots",
  "training.boostcamp_program_versions",
  "training.sessions",
  "training.exercise_variants",
  "training.sets",
  "physical_activity.sessions",
  "skiline.passes",
  "skiline.days",
  "nutrition.foods",
  "nutrition.meals",
  "nutrition.meal_items",
  "nutrition.food_imports",
  "nutrition.food_mappings",
  "nutrition.food_components",
  "nutrition.food_nutrient_sets",
  "nutrition.food_nutrients",
  "nutrition.days",
  "nutrition.entries",
  "nutrition.reported_days",
  "nutrition.targets",
  "nutrition.target_history",
];
const snapshotStart = "dacho-dev-sync-start";
const sudoPrompt = "VPS sudo password (input hidden):";
const fieldSeparator = "|";
const accountPrefix = "account" + fieldSeparator;
const sourcePsql = "env PGCLIENTENCODING=UTF8 psql -X -qAtw -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -h /var/run/postgresql -p 5434 -U postgres -d dacho_me";

export function exportSql(email) {
  const account = `email = convert_from(decode('${Buffer.from(email).toString("hex")}', 'hex'), 'UTF8')`;
  return `
    BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SET LOCAL statement_timeout = '2min';
    SELECT '${accountPrefix}' || to_jsonb(calendar_timezone)::text
      FROM identity."user" WHERE ${account};
    ${tables.map(table => `
      SELECT '${table}${fieldSeparator}' || (to_jsonb(tracker) - 'user_id')::text
      FROM ${table} AS tracker
      WHERE user_id = (SELECT id FROM identity."user" WHERE ${account});
    `).join("\n")}
    COMMIT;
    SELECT 'complete';
  `;
}

export async function importSnapshot(pool, lines, sourceDone) {
  const source = lines[Symbol.asyncIterator]();
  const header = (await source.next()).value;
  if (header === undefined || header === "complete") {
    if (await sourceDone !== 0) throw new Error("The SSH export failed. Check the SSH or sudo output above.");
    throw new Error(header === "complete" ? "No production account matched --account." : "The SSH export returned no snapshot.");
  }
  if (!header.startsWith(accountPrefix)) throw new Error("The SSH export returned an invalid account header.");
  const timezone = JSON.parse(header.slice(accountPrefix.length));
  if (typeof timezone !== "string") throw new Error("The source timezone is missing.");

  await inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout = '10s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtext('dacho-dev-sync'))");
    await db.query(`LOCK TABLE ${tables.join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
    await ensureDemoAccount(db, hashPassword);
    await db.query('UPDATE identity."user" SET calendar_timezone=$1 WHERE id=$2', [timezone, demoUser]);
    for (const table of tables.toReversed()) {
      await db.query(`DELETE FROM ${table} WHERE user_id=$1`, [demoUser]);
    }

    let currentIndex = -1;
    let batch = [];
    async function flush() {
      if (!batch.length) return;
      const table = tables[currentIndex];
      await db.query(`
        INSERT INTO ${table}
        SELECT (jsonb_populate_record(NULL::${table}, row_data || jsonb_build_object('user_id', $2::text))).*
        FROM jsonb_array_elements($1::jsonb) AS records(row_data)
      `, ["[" + batch.join(",") + "]", demoUser]);
      batch = [];
    }

    let complete = false;
    for await (const line of { [Symbol.asyncIterator]: () => source }) {
      if (line === "complete") {
        complete = true;
        break;
      }
      const separator = line.indexOf(fieldSeparator);
      const table = line.slice(0, separator);
      const index = tables.indexOf(table);
      if (separator <= 0 || index < 0 || index < currentIndex) {
        throw new Error("Unexpected tracker data in the SSH export.");
      }
      if (index !== currentIndex) {
        await flush();
        currentIndex = index;
      }
      batch.push(line.slice(separator + 1));
      if (batch.length === 500) await flush();
    }
    if (!complete || await sourceDone !== 0) throw new Error("The SSH export ended before the snapshot completed.");
    await flush();

    // Both global identity columns were copied into the dedicated sync database.
    for (const [table, column] of [["body.measurement_fields", "id"], ["goals.definition_history", "sequence"]]) {
      const { rows: [{ next }] } = await db.query(`SELECT coalesce(max(${column}), 0) + 1 AS next FROM ${table}`);
      await db.query(`ALTER TABLE ${table} ALTER COLUMN ${column} RESTART WITH ${BigInt(next)}`);
    }
  });
}

export function sshExport(host, account, interactive) {
  const sql = exportSql(account);
  let command = `sudo -n -u postgres ${sourcePsql}`;
  if (interactive) {
    // Send SQL through a pipe on the VPS. sudo can then read directly from the
    // SSH terminal, while psql still gets SQL rather than terminal input.
    const encoded = Buffer.from(`SELECT chr(10) || '${snapshotStart}';\n${sql}`).toString("base64");
    command = `stty -opost && printf '%s' '${encoded}' | base64 -d | sudo -p '${sudoPrompt} ' -u postgres ${sourcePsql}`;
  }
  return {
    args: [
      interactive ? "-tt" : "-T",
      "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10", "--", host, command,
    ],
    stdin: interactive ? null : sql,
  };
}

export function watchSudoPrompt(output, report) {
  // sudo can emit the prompt without a line ending. Detect its fixed text
  // as bytes arrive and stop before the snapshot starts.
  const overlap = Math.max(sudoPrompt.length, snapshotStart.length) - 1;
  let tail = "";
  output.on("data", function onChunk(chunk) {
    const [preamble, snapshot] = (tail + chunk.toString("utf8")).split(snapshotStart, 2);
    const parts = preamble.split(sudoPrompt);
    for (let index = 1; index < parts.length; index++) report(sudoPrompt);
    tail = parts.at(-1).slice(-overlap);
    if (snapshot !== undefined) output.off("data", onChunk);
  });
}

export async function* terminalSnapshot(lines, report) {
  // SSH combines the terminal's stdout and stderr. Report sudo output only
  // before psql begins emitting the snapshot.
  let started = false;
  for await (const line of lines) {
    if (!line.trim()) continue;
    if (!started) {
      if (line === snapshotStart) started = true;
      else if (line.startsWith("sudo:") || line === "Sorry, try again.") report(line);
      continue;
    }
    // psql's SQLSTATE verbosity omits SQL and data from remote errors.
    const error = /^ERROR:\s+([A-Z0-9]{5})$/.exec(line);
    if (error) report(`Production PostgreSQL export failed (SQLSTATE ${error[1]}).`);
    else yield line;
  }
}

async function sync(host, account) {
  startDevPostgres();
  const setup = new pg.Pool({ connectionString: devDatabase, connectionTimeoutMillis: 5_000 });
  try {
    const exists = await setup.query("SELECT 1 FROM pg_database WHERE datname='dacho_dev_sync'");
    if (!exists.rowCount) {
      try {
        await setup.query("CREATE DATABASE dacho_dev_sync");
      } catch (error) {
        if (error.code !== "42P04") throw error;
      }
    }
  } finally {
    await setup.end();
  }

  const pool = new pg.Pool({ connectionString: syncedDatabase, connectionTimeoutMillis: 5_000 });
  try {
    await migratePostgres(pool);
    const interactive = !!process.stdin.isTTY;
    const request = sshExport(host, account, interactive);
    const ssh = spawn("ssh", request.args, {
      stdio: [interactive ? "inherit" : "pipe", "pipe", "inherit"],
    });
    const done = once(ssh, "close").then(([code]) => code, () => null);
    const lines = createInterface({ input: ssh.stdout, crlfDelay: Infinity });
    const report = line => process.stderr.write(line + "\r\n");
    if (interactive) watchSudoPrompt(ssh.stdout, report);
    if (ssh.stdin) {
      ssh.stdin.on("error", () => {});
      ssh.stdin.end(request.stdin);
    }
    try {
      const snapshot = interactive ? terminalSnapshot(lines, report) : lines;
      await importSnapshot(pool, snapshot, done);
    } finally {
      lines.close();
      if (ssh.exitCode === null && ssh.signalCode === null) ssh.kill();
      await done;
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      ssh: { type: "string" },
      account: { type: "string" },
      help: { type: "boolean" },
    } });
    const usage = "npm run dev:sync -- --ssh <operator-ssh-alias> --account <production-email>";
    if (values.help) console.log(usage);
    else {
      const account = values.account?.trim().toLowerCase();
      if (!values.ssh || !/^(?:[\w][\w.-]*@)?[\w][\w.-]*$/.test(values.ssh) || !account?.includes("@")) {
        throw new Error(usage);
      }
      await sync(values.ssh, account);
      console.log("Tracker snapshot refreshed. Open it with npm run dev -- --synced.");
    }
  } catch (error) {
    // PostgreSQL errors can contain private values. Report the SQLSTATE alone.
    console.error(error.code ? `Sync failed (${error.code}). The snapshot was not replaced.` : error.message);
    process.exitCode = 1;
  }
}
