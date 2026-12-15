import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn, host } from "./accounts.mjs";
import { oauth } from "./oauth.mjs";

const run = promisify(execFile);
const checkScript = fileURLToPath(new URL("./verify-restored-app.mjs", import.meta.url));
function libpqUrl(url) {
  const clean = new URL(url);
  clean.searchParams.delete("options");
  return clean.href;
}

test("R4 recovery boots a fresh app from a PostgreSQL dump, matching files, and the original application key", async t => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const { directory, pool, url } = fixture;
  const app = await fixture.startApp();
  const email = await seedAccount(pool, "recoverable", { files: true, weight: true, places: true, boostcamp: true });
  await seedAccount(pool, "neighbor", { files: true, weight: true, places: true });
  const owner = (await signIn(app, email)).headers;
  const send = async (method, path, headers, payload, status = 200) => {
    const response = await app.inject({ method, url: path, headers, payload });
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  };
  const upload = Buffer.from("synthetic private file\n");
  const pending = await send("POST", "/uploads", owner,
    { name: "recovery.txt", type: "text/plain", size: upload.length, visibility: "private", expiry: "permanent" }, 201);
  const { file } = await send("PUT", "/uploads/" + pending.uploadId,
    { ...owner, "upload-offset": "0", "content-type": "application/octet-stream" }, upload, 201);
  const { token } = await send("POST", "/api-keys", owner, { name: "Restorable key" }, 201);
  const { access_token: access } = await oauth(app).connect(owner, "files:read body:read");
  await send("POST", "/weight/measurements", owner, { day: "2026-01-03", time: "", kg: 73, booking: randomUUID() });
  const { configuration } = await send("POST", "/places/devices", owner,
    { name: "Restorable tracker", tracker: "RT", timezone: "UTC" }, 201);
  const basic = "Basic " + Buffer.from(configuration.username + ":" + configuration.password).toString("base64");
  await send("POST", "/integrations/owntracks", { host, authorization: basic, "x-forwarded-proto": "https" },
    { _type: "location", tst: 1767438000, lat: 42, lon: 12 });

  const { seal } = await import("../../dist/src/shared/credential-seal.js");
  await pool.query("INSERT INTO integrations.connections (user_id,provider,credential_secret) VALUES ($1,'boostcamp',$2)",
    ["recoverable", seal("recoverable", "boostcamp", "offline fixture refresh token")]);

  // Both writers and fixture jobs are idle from here until the dump and file copy finish.
  const snapshot = join(directory, "snapshot");
  const recovered = join(directory, "recovered");
  await mkdir(snapshot, { mode: 0o700 });
  await mkdir(recovered, { mode: 0o700 });
  await run("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--file", join(snapshot, "app.dump"), "--dbname", libpqUrl(url)]);
  await run("tar", ["-cf", join(snapshot, "files.tar"), "-C", directory, "uploads", "pending"]);
  await writeFile(join(snapshot, "test-config.json"), JSON.stringify({
    authSecret: process.env.BETTER_AUTH_SECRET, filePath: new URL(file.mediaUrl).pathname.replace(/^\/raw\//, "/media/"), fileId: file.id, token, access, basic,
  }), { mode: 0o600 });
  const artifacts = ["app.dump", "files.tar", "test-config.json"];
  const sha256 = async name => createHash("sha256").update(await readFile(join(snapshot, name))).digest("hex");
  await writeFile(join(snapshot, "SHA256SUMS"), (await Promise.all(artifacts.map(async name => (await sha256(name)) + "  " + name))).join("\n") + "\n");
  await run("sha256sum", ["--check", "--strict", "SHA256SUMS"], { cwd: snapshot });
  await run("tar", ["-xf", join(snapshot, "files.tar"), "-C", recovered]);

  const database = "dacho_fixture_restore_" + randomBytes(8).toString("hex");
  const target = new URL(url);
  target.pathname = "/" + database;
  await pool.query(`CREATE DATABASE "${database}"`);
  try {
    await run("pg_restore", ["--exit-on-error", "--single-transaction", "--no-owner", "--no-acl",
      "--dbname", libpqUrl(target), join(snapshot, "app.dump")]);
    const { stdout } = await run(process.execPath, [checkScript, join(snapshot, "test-config.json")], {
      env: { ...process.env, DATABASE_URL: target.href, UPLOAD_DIR: join(recovered, "uploads"), EMAIL_TRANSPORT: "test" },
    });
    assert.match(stdout, /Restored application checks passed/);
  } finally {
    await pool.query(`DROP DATABASE "${database}"`);
  }
});
