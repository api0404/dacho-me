import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, seedAccount, signIn } from "./accounts.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, message) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await pause(50);
  }
  assert.fail(message);
}

test("lost connections, late work, slow uploads and rate limits", async (t) => {
  const fixture = await disposablePostgres();
  t.after(() => fixture.close());
  const { pool } = fixture;
  pool.on("error", () => {});
  const email = await seedAccount(pool, "owner", { files: true });
  const app = await fixture.startApp();
  const { headers } = await signIn(app, email);
  const { inSavepoint, inTransaction, postgresConnection, postgresPool } =
    await import("../../dist/src/shared/postgres.js");
  const runtime = postgresPool();
  const pid = async (client) =>
    (await client.query("SELECT pg_backend_pid() pid")).rows[0].pid;
  const terminate = (id) => pool.query("SELECT pg_terminate_backend($1)", [id]);

  await t.test("a terminated idle or checked-out connection is replaced", async () => {
    await terminate(await pid(runtime));
    await pause(200);
    assert.equal((await runtime.query("SELECT 1 n")).rows[0].n, 1);
    const client = await runtime.connect();
    await terminate(await pid(client));
    await pause(200);
    await assert.rejects(client.query("SELECT 1"));
    client.release(true);
    assert.equal((await runtime.query("SELECT 1 n")).rows[0].n, 1);
  });

  await t.test("work that outlives a transaction uses the pool", async () => {
    let finish, late;
    const gate = new Promise((resolve) => (finish = resolve));
    await inTransaction(runtime, async (client) => {
      assert.equal(postgresConnection(), client);
      late = gate.then(async () => {
        assert.equal(postgresConnection(), runtime);
        await inSavepoint(() => postgresConnection().query("SELECT 1"));
        return inTransaction(runtime, async (next) => {
          const id = async () => (await next.query("SELECT pg_current_xact_id()::text id")).rows[0].id;
          return (await id()) === (await id());
        });
      });
    });
    finish();
    assert.equal(await late, true);
  });

  await t.test("stalled chunks hold no connection and a chunk is stored once", async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address();
    const start = async (size) => {
      const created = await app.inject({ method: "POST", url: "/uploads", headers,
        payload: { name: "chunk.bin", mime: "application/octet-stream", size } });
      assert.equal(created.statusCode, 201, created.body);
      return created.json().uploadId;
    };
    const put = (id, offset, length) => {
      const upload = request({ port, host: "127.0.0.1", method: "PUT", path: "/uploads/" + id,
        headers: { ...headers, "content-length": length, "upload-offset": offset, "content-type": "application/octet-stream" } });
      const response = new Promise((resolve) => {
        upload.on("error", () => resolve(null));
        upload.on("response", (r) => { r.resume(); r.on("end", () => resolve(r.statusCode)); });
      });
      return { upload, response };
    };
    const stalled = [];
    for (let i = 0; i < 12; i++) {
      const item = put(await start(100_000), 0, 100_000);
      item.upload.write(Buffer.alloc(1_000));
      stalled.push(item);
    }
    await pause(300);
    const { rows: [{ n }] } = await pool.query(
      "SELECT count(*)::int n FROM pg_stat_activity WHERE state='idle in transaction' AND datname=current_database()");
    assert.equal(n, 0);
    assert.equal((await app.inject({ url: "/health", headers: browser })).statusCode, 200);
    for (const { upload } of stalled) upload.destroy();
    await Promise.all(stalled.map(({ response }) => response));

    // The offset is checked again after the body arrived.
    const id = await start(10);
    const raced = put(id, 0, 5);
    raced.upload.write("abc");
    await pause(150);
    await pool.query("UPDATE library.pending_uploads SET received_size=2 WHERE id=$1", [id]);
    raced.upload.end("de");
    assert.equal(await raced.response, 409);
    await pool.query("UPDATE library.pending_uploads SET received_size=0 WHERE id=$1", [id]);

    const send = (offset, payload) => app.inject({ method: "PUT", url: "/uploads/" + id, payload,
      headers: { ...headers, "upload-offset": String(offset), "content-type": "application/octet-stream" } });
    let first;
    await until(async () => (first = await send(0, Buffer.from("hello"))).statusCode !== 409, "upload stays locked");
    assert.ok(first.statusCode < 300, first.body);
    assert.equal((await send(0, Buffer.from("hello"))).statusCode, 409);
    const last = await send(5, Buffer.from("world"));
    assert.equal(last.statusCode, 201, last.body);
    const { rows: [file] } = await pool.query("SELECT size::int FROM library.files WHERE id=$1", [last.json().file.id]);
    assert.equal(file.size, 10);
  });

  await t.test("one widget client cannot use up the limit of another", async () => {
    const hit = async (ip) => (await app.inject({ url: "/widgets/v1/data/nutrition",
      headers: { ...browser, "x-real-ip": ip } })).statusCode;
    const codes = [];
    for (let i = 0; i < 40; i++) codes.push(await hit("198.51.100.1"));
    assert.equal(codes[0], 401);
    assert.equal(codes.at(-1), 429);
    assert.equal(await hit("203.0.113.9"), 401);
  });

  await t.test("time zone aliases are stored under the database's name", async () => {
    const set = async (timezone) => {
      const result = await app.inject({ method: "PUT", url: "/account/calendar", headers, payload: { timezone } });
      assert.equal(result.statusCode, 200, timezone + ": " + result.body);
      return result.json().timezone;
    };
    assert.equal(await set("Asia/Kolkata"), "Asia/Kolkata");
    await set("Europe/Vienna");
    const stored = await set("Asia/Calcutta");
    assert.equal((await pool.query("SELECT now() AT TIME ZONE $1 = now() AT TIME ZONE 'Asia/Kolkata' same", [stored])).rows[0].same, true);
    assert.equal(await set("europe/vienna"), "Europe/Vienna");
  });
});
