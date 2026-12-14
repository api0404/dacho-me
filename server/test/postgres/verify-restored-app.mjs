import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { host, signIn } from "./accounts.mjs";
import { rpc } from "./oauth.mjs";

const config = JSON.parse(await readFile(process.argv[2], "utf8"));
process.env.BETTER_AUTH_SECRET = config.authSecret;

const { buildApp } = await import("../../dist/src/app.js");
const { postgresPool, closePostgres } = await import("../../dist/src/shared/postgres.js");
const { unseal } = await import("../../dist/src/shared/credential-seal.js");
const { verifyDatabaseMigrations } = await import("../../dist/src/shared/database-readiness.js");
await verifyDatabaseMigrations();
const app = await buildApp();
try {
  const { headers: owner } = await signIn(app, "recoverable@example.test");
  const { headers: neighbor } = await signIn(app, "neighbor@example.test");
  const media = cookie => app.inject({ url: config.filePath, headers: { host: "f.dacho.me", ...(cookie && { cookie }) } });
  assert.equal((await media()).statusCode, 403);
  assert.equal((await media(neighbor.cookie)).statusCode, 403);
  const file = await media(owner.cookie);
  assert.equal(file.statusCode, 200);
  assert.equal(file.body, "synthetic private file\n");
  const weights = await app.inject({ url: "/weight/measurements", headers: owner });
  assert.equal(weights.statusCode, 200);
  assert.deepEqual(weights.json().measurements.map(entry => entry.kg), [73]);
  const mcp = await rpc(app, config.access, "tools/call", { name: "get_file", arguments: { file_id: config.fileId } });
  assert.equal(mcp.statusCode, 200);
  assert.equal(mcp.json().result.structuredContent.file.id, config.fileId);
  const key = await app.inject({ method: "POST", url: "/uploads", headers: { host, "x-api-key": config.token },
    payload: { name: "after-restore.txt", type: "text/plain", size: 2, visibility: "private", expiry: "permanent" } });
  assert.equal(key.statusCode, 201);
  const locations = await app.inject({ url: "/places/measurements?from=2026-01-03&to=2026-01-03", headers: owner });
  assert.equal(locations.json().items.length, 1);
  const received = await app.inject({ method: "POST", url: "/integrations/owntracks",
    headers: { host, authorization: config.basic, "x-forwarded-proto": "https" },
    payload: { _type: "location", tst: 1767438060, lat: 42, lon: 12 } });
  assert.equal(received.statusCode, 200);
  const after = await app.inject({ url: "/places/measurements?from=2026-01-03&to=2026-01-03", headers: owner });
  assert.equal(after.json().items.length, 2);
  const { rows: [{ refresh_secret: sealed }] } = await postgresPool().query(
    "SELECT credential_secret AS refresh_secret FROM integrations.connections WHERE user_id='recoverable' AND provider='boostcamp'");
  assert.equal(unseal("recoverable", "boostcamp", sealed), "offline fixture refresh token");
  assert.throws(() => unseal("neighbor", "boostcamp", sealed));
  console.log("Restored application checks passed.");
} finally {
  await app.close();
  await closePostgres();
}
