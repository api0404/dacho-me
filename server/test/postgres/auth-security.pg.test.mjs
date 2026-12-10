import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, host, password, seedAccount, signIn } from "./accounts.mjs";

let fixture, app, owner, other, disabled;
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  const { pool } = fixture;
  owner = (await signIn(app, await seedAccount(pool, "owner", {}, "admin"))).headers;
  other = (await signIn(app, await seedAccount(pool, "other", { weight: true, files: true }))).headers;
  disabled = (await signIn(app, await seedAccount(pool, "disabled"))).headers;
});
after(() => fixture?.close());

const send = (method, url, headers, payload) => app.inject({ method, url, headers, payload });

test("R2 verifies actual sign-in, secure cookies, browser origin and host routing", async () => {
  const { result } = await signIn(app, "owner@example.test");
  const session = result.cookies.find(cookie => cookie.name.endsWith(".session_token"));
  assert.ok(session?.name.startsWith("__Secure-"));
  assert.equal(session.secure, true);
  assert.equal(session.httpOnly, true);
  assert.equal(session.sameSite.toLowerCase(), "lax");
  assert.equal(session.domain, "dacho.me");

  const credentials = { email: "owner@example.test", password };
  const sessions = async () => (await fixture.pool.query("SELECT id FROM identity.session ORDER BY id")).rows;
  const before = await sessions();
  assert.equal((await send("POST", "/auth/sign-in/email", { host, origin: "https://example.test" }, credentials)).statusCode, 403);
  assert.equal((await send("POST", "/auth/sign-in/email", { ...browser, host: "f.dacho.me" }, credentials)).statusCode, 404);
  assert.deepEqual(await sessions(), before);
});

test("R2 denies anonymous, foreign, disabled, and untrusted-origin tracker writes without changing records", async () => {
  const collection = "/weight/measurements";
  const payload = { day: "2026-01-03", time: "", kg: 73, booking: randomUUID() };
  const saved = await send("POST", collection, owner, payload);
  assert.equal(saved.statusCode, 200, saved.body);
  const { id, revision } = saved.json();
  const before = (await send("GET", collection, owner)).json();
  const exact = collection + "/" + id;
  assert.equal((await send("GET", collection, { host })).statusCode, 401);
  assert.equal((await send("GET", collection, disabled)).statusCode, 403);
  assert.equal((await send("POST", collection, disabled, payload)).statusCode, 403);
  assert.equal((await send("POST", collection, { ...owner, origin: "https://example.test" }, payload)).statusCode, 403);
  assert.equal((await send("PATCH", exact, other, { day: payload.day, time: "", kg: 99, revision })).statusCode, 404);
  assert.equal((await send("DELETE", exact + "?revision=" + revision, other)).statusCode, 409);
  assert.ok(!(await send("GET", collection, other)).json().measurements.some(item => item.id === id));
  assert.deepEqual((await send("GET", collection, owner)).json(), before);
  assert.equal((await send("GET", "/admin/users", other)).statusCode, 403);

  assert.equal((await send("PATCH", "/admin/users/other/modules", owner, { weight: false })).statusCode, 200);
  assert.equal((await send("GET", collection, other)).statusCode, 403);
  assert.equal((await send("PATCH", "/admin/users/other/modules", owner, { weight: true })).statusCode, 200);
  assert.equal((await send("GET", collection, other)).statusCode, 200);
});

test("R2 enforces invite expiry and single use and applies default and explicit grants", async () => {
  const { pool } = fixture;
  async function invite(payload) {
    const response = await send("POST", "/admin/invites", owner, payload);
    assert.equal(response.statusCode, 201, response.body);
    const { id, url } = response.json().invite;
    return { id, token: new URL(url).searchParams.get("invite") };
  }
  const register = (token, email) => send("POST", "/auth/sign-up/email", { ...browser, "x-invite-token": token },
    { email, password, name: "Invite fixture" });
  const expired = await invite({});
  await pool.query("UPDATE identity.invites SET expires_at=now()-interval '1 second' WHERE id=$1", [expired.id]);
  assert.equal((await register(expired.token, "expired@example.test")).statusCode, 403);

  const active = await invite({});
  const email = "invited@example.test";
  const joined = await register(active.token, email);
  assert.equal(joined.statusCode, 200, joined.body);
  assert.equal((await register(active.token, "reuse@example.test")).statusCode, 403);
  assert.deepEqual((await pool.query("SELECT id,use_count FROM identity.invites WHERE id=ANY($1) ORDER BY use_count",
    [[expired.id, active.id]])).rows, [{ id: expired.id, use_count: 0 }, { id: active.id, use_count: 1 }]);
  assert.equal((await pool.query('SELECT 1 FROM identity."user" WHERE email=ANY($1)', [["expired@example.test", "reuse@example.test"]])).rowCount, 0);
  const { sentEmails } = await import("../../dist/src/domains/identity/email.js");
  const verify = new URL(sentEmails.find(message => message.to === email).text.match(/https:\/\/\S+/)[0]);
  const verified = await send("GET", verify.pathname + verify.search, browser);
  assert.ok([200, 302].includes(verified.statusCode), verified.body);
  const invited = (await signIn(app, email)).headers;
  assert.equal((await send("GET", "/page-session?module=atlas", invited)).statusCode, 204);
  assert.equal((await send("GET", "/files", invited)).statusCode, 200);
  assert.equal((await send("GET", "/weight/measurements", invited)).statusCode, 403);

  const explicit = await invite({ modules: { weight: true } });
  const custom = await register(explicit.token, "custom@example.test");
  assert.equal(custom.statusCode, 200, custom.body);
  const { rows } = await pool.query("SELECT files,atlas,weight FROM identity.user_modules WHERE user_id=$1", [custom.json().user.id]);
  assert.deepEqual(rows, [{ files: false, atlas: false, weight: true }]);
});

test("R2 revokes only the intended browser sessions and upload keys", async () => {
  const created = await send("POST", "/api-keys", other, { name: "Disposable upload key" });
  assert.equal(created.statusCode, 201, created.body);
  const { id, token } = created.json();
  const key = { host, "x-api-key": token };
  const upload = { name: "test.txt", type: "text/plain", size: 12, visibility: "private", expiry: "permanent" };
  assert.equal((await send("POST", "/uploads", key, upload)).statusCode, 201);
  assert.equal((await send("POST", "/uploads", { ...key, origin: "https://example.test" }, upload)).statusCode, 403);
  assert.equal((await send("GET", "/api-keys", key)).statusCode, 401);
  assert.equal((await send("DELETE", "/api-keys/" + id, owner)).statusCode, 404);
  assert.equal((await send("POST", "/uploads", key, upload)).statusCode, 201);
  assert.equal((await send("DELETE", "/api-keys/" + id, other)).statusCode, 200);
  assert.equal((await send("POST", "/uploads", key, upload)).statusCode, 401);
  assert.equal((await fixture.pool.query("SELECT id FROM library.pending_uploads WHERE user_id='other'")).rowCount, 2);
  assert.equal((await send("DELETE", "/admin/users/other/sessions", owner)).statusCode, 200);
  assert.equal((await send("GET", "/files", other)).statusCode, 401);
  assert.equal((await send("GET", "/files", owner)).statusCode, 200);
});
