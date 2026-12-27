import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount } from "./accounts.mjs";

test("saved credentials move to the separate key once", async (t) => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const { pool } = fixture;
  await seedAccount(pool, "owner");
  const { seal } = await import("../../dist/src/shared/credential-seal.js");
  const mysports = "global:occupancy:mysports";
  await pool.query("INSERT INTO integrations.connections(user_id,provider,credential_secret,state) VALUES('owner','boostcamp',$1,'connected'),('owner','renpho',$2,'connected')",
    [seal("owner", "boostcamp", "one"), seal("owner", "provider:renpho", "two")]);
  await pool.query("INSERT INTO integrations.connections(provider,credential_secret,session_secret,state) VALUES('mysports',$1,$2,'connected') ON CONFLICT(id) DO UPDATE SET credential_secret=excluded.credential_secret,session_secret=excluded.session_secret",
    [seal(mysports, "member-credentials", "three"), seal(mysports, "member-session", "four")]);
  await pool.query("INSERT INTO school.sources(user_id,source,connection_id,secret) VALUES('owner','moodle',$1,$2)",
    [randomUUID(), seal("owner", "school:moodle", "five")]);
  await pool.query("INSERT INTO school.feeds(user_id,token_hash,token_secret) VALUES('owner','hash',$1)", [seal("owner", "school:feed", "six")]);

  const run = (environment, args) => spawnSync(process.execPath, args,
    { env: { ...process.env, ...environment }, encoding: "utf8" });
  const script = [fileURLToPath(new URL("../../dist/scripts/reseal-credentials.mjs", import.meta.url))];
  const key = { DACHO_CREDENTIAL_KEY: "k".repeat(40) };
  assert.notEqual(run({ DACHO_CREDENTIAL_KEY: "" }, script).status, 0);
  const first = run(key, script);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout), { resealed: 6, unreadable: 0 });
  assert.deepEqual(JSON.parse(run(key, script).stdout), { resealed: 0, unreadable: 0 });

  // The sign-in secret no longer matters for these values.
  const { rows: [{ value }] } = await pool.query("SELECT credential_secret value FROM integrations.connections WHERE provider='renpho'");
  const module = new URL("../../dist/src/shared/credential-seal.js", import.meta.url).href;
  const opened = run({ ...key, BETTER_AUTH_SECRET: "n".repeat(40) }, ["--input-type=module", "-e",
    `import { unseal } from ${JSON.stringify(module)}; console.log(unseal("owner","provider:renpho",${JSON.stringify(value)}))`]);
  assert.equal(opened.stdout.trim(), "two", opened.stderr);
});
