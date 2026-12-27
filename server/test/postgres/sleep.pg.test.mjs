import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";
import { oauth, sdkClient } from "./oauth.mjs";

const user = "sleep-owner", other = "sleep-other";
let fixture, pool, app, headers, otherHeaders, key, keyId, store, clock;
before(async () => {
  fixture = await disposablePostgres();
  ({ pool } = fixture);
  app = await fixture.startApp();
  headers = (await signIn(app, await seedAccount(pool, user, { boostcamp: true }))).headers;
  otherHeaders = (await signIn(app, await seedAccount(pool, other, { boostcamp: true }))).headers;
  store = await import("../../dist/src/domains/activity/sleep-store.js");
  clock = (await import("../../dist/src/domains/activity/sleep-model.js")).sleepClock("Europe/Vienna");
  const issued = await app.inject({ method: "POST", url: "/activity/keys", headers, payload: { name: "Sleep" } });
  assert.equal(issued.statusCode, 201, issued.body);
  ({ token: key, id: keyId } = issued.json());
});
after(() => fixture?.close());

const send = (payload, token = key) => app.inject({
  method: "POST", url: "/activity/sleep/signals", headers: { host, ...(token ? { "x-api-key": token } : {}) }, payload,
});
const rows = async (sql, values = [user]) => (await pool.query(sql, values)).rows;

test("the Shortcut only needs an active key and one field", async () => {
  const sent = await send({ event: "Closed " });
  assert.equal(sent.statusCode, 200, sent.body);
  assert.equal(sent.json().ok, true);
  assert.equal((await rows("SELECT last_signal_kind FROM activity.sleep_status WHERE user_id=$1"))[0].last_signal_kind, "closed");
  assert.ok((await rows("SELECT last_used_at FROM activity.keys WHERE user_id=$1"))[0].last_used_at);
  assert.equal((await send({ event: "locked" })).statusCode, 400);
  assert.equal((await send({})).statusCode, 400);
  assert.equal((await send({ event: "closed" }, "")).statusCode, 401);
  assert.equal((await send({ event: "closed" }, "dacho_activity_" + "x".repeat(43))).statusCode, 401);
  // The key can send signals but never read or confirm nights.
  assert.equal((await app.inject({ method: "GET", url: "/activity/sleep", headers: { host, "x-api-key": key } })).statusCode, 403);
  await pool.query("DELETE FROM activity.sleep_signals");
});

test("only signals that can describe a night are stored", async () => {
  const at = (day, time) => clock.at(day, time);
  assert.deepEqual(await store.recordSleepSignal(user, keyId, "opened", at("2026-02-09", "15:00")), { recorded: false });
  assert.equal((await rows("SELECT 1 FROM activity.sleep_signals WHERE user_id=$1")).length, 0);
  for (const [day, time, kind] of [["2026-02-09", "23:40", "closed"], ["2026-02-10", "07:15", "alarm"], ["2026-02-10", "07:15", "alarm"]])
    assert.deepEqual(await store.recordSleepSignal(user, keyId, kind, at(day, time)), { recorded: true });
  assert.equal((await rows("SELECT 1 FROM activity.sleep_signals WHERE user_id=$1")).length, 2);
});

test("the morning check asks once and keeps the confirmed times", async () => {
  const at = time => clock.at("2026-02-10", time);
  assert.equal((await store.sleepOverview(user, at("04:30"))).check, false);
  const morning = await store.sleepOverview(user, at("08:00"));
  assert.equal(morning.day, "2026-02-10");
  assert.equal(morning.check, true);
  assert.deepEqual(morning.nights, [{ day: "2026-02-10", estimate: { bedtime: "23:40", wake: "07:15", minutes: 455 }, confirmed: null }]);
  assert.equal((await store.sleepOverview(user, at("18:00"))).check, false);

  await assert.rejects(store.saveSleepNight(user, "2026-02-10", { bedtime: "23:40", wake: "09:00", quality: null }, at("08:00")), /future/);
  await assert.rejects(store.saveSleepNight(user, "2026-02-10", { bedtime: "07:10", wake: "07:15", quality: null }, at("08:00")), /30 minutes/);
  await assert.rejects(store.saveSleepNight(user, "2026-02-11", { bedtime: "23:40", wake: "07:00", quality: null }, at("08:00")), /90 nights/);
  assert.deepEqual(await store.saveSleepNight(user, "2026-02-10", { bedtime: "00:20", wake: "07:15", quality: 4 }, at("08:00")), { day: "2026-02-10", minutes: 415, quality: 4 });
  const done = await store.sleepOverview(user, at("08:05"));
  assert.equal(done.check, false);
  assert.deepEqual(done.nights[0].confirmed, { bedtime: "00:20", wake: "07:15", minutes: 415, quality: 4 });
  assert.deepEqual(done.nights[0].estimate, { bedtime: "23:40", wake: "07:15", minutes: 455 });
  assert.deepEqual((await store.sleepOverview(other, at("08:05"))).nights, []);
});

test("the browser confirms nights for its own account only", async () => {
  const day = clock.dayAt(Date.now() - 86_400_000);
  const url = "/activity/sleep/nights/" + day;
  const payload = { bedtime: "23:30", wake: "07:00", quality: null };
  const saved = await app.inject({ method: "PUT", url, headers, payload });
  assert.equal(saved.statusCode, 200, saved.body);
  for (const bad of [{ ...payload, quality: 6 }, { ...payload, wake: "7:00" }, { bedtime: "23:30" }, { ...payload, extra: 1 }])
    assert.equal((await app.inject({ method: "PUT", url, headers, payload: bad })).statusCode, 400);
  assert.equal((await app.inject({ method: "PUT", url: "/activity/sleep/nights/yesterday", headers, payload })).statusCode, 400);
  assert.equal((await app.inject({ method: "GET", url: "/activity/sleep", headers })).json().nights[0].confirmed.minutes, 450);
  assert.deepEqual((await app.inject({ method: "GET", url: "/activity/sleep", headers: otherHeaders })).json().nights, []);
});

test("history covers 90 nights and analytics reads confirmed nights only", async () => {
  for (const [days, status] of [["90", 200], ["1", 200], ["91", 400], ["0", 400], ["x", 400]])
    assert.equal((await app.inject({ method: "GET", url: "/activity/sleep?days=" + days, headers })).statusCode, status, days);
  const catalog = await app.inject({ method: "GET", url: "/analytics/catalog", headers });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.match(catalog.body, /"sleep\.duration"/);
  assert.match(catalog.body, /"sleep\.quality"/);
  const range = ["2026-02-01", "2026-02-28"];
  assert.deepEqual(await store.sleepObservations(user, "sleep.quality", ...range), [{ day: "2026-02-10", value: 4 }]);
  const [night] = await store.sleepObservations(user, "sleep.duration", ...range);
  assert.equal(Math.round(night.value * 60), 415);
  const query = await app.inject({ method: "POST", url: "/analytics/query", headers, payload: { metrics: [{ metric: "sleep.duration", aggregation: "avg" }], range: { start: range[0], end: range[1] }, grain: "month" } });
  assert.equal(query.statusCode, 200, query.body);
  assert.match(query.body, /6\.91/);
});

test("MCP reads nights and confirms them only with its own permission", async t => {
  const connect = async (scope, as = otherHeaders) => {
    const client = await sdkClient(app, (await oauth(app).connect(as, scope)).access_token);
    t.after(() => client.close());
    const names = (await client.listTools()).tools.map(tool => tool.name);
    return { names, call: (name, args = {}) => client.callTool({ name, arguments: args }) };
  };
  const reader = await connect("activity:read"), writer = await connect("activity:read sleep:write"), foreign = await connect("activity:read", headers);
  assert.ok(reader.names.includes("get_sleep"));
  assert.ok(!reader.names.includes("confirm_sleep"));
  assert.ok((await reader.call("confirm_sleep", { day: "2026-02-10", bedtime: "23:00", wake: "07:00" })).isError);
  assert.ok(writer.names.includes("confirm_sleep"));

  const today = clock.dayAt(Date.now());
  const day = clock.dayAt(clock.at(today, "12:00") - 86_400_000), evening = clock.dayAt(clock.at(day, "12:00") - 86_400_000);
  const otherKey = (await app.inject({ method: "POST", url: "/activity/keys", headers: otherHeaders, payload: { name: "Sleep" } })).json().id;
  await store.recordSleepSignal(other, otherKey, "closed", clock.at(evening, "23:40"));
  await store.recordSleepSignal(other, otherKey, "opened", clock.at(day, "07:10"));
  const read = async (from, args) => { const result = await from.call("get_sleep", args); assert.ok(!result.isError, JSON.stringify(result)); return result.structuredContent; };
  const open = await read(reader);
  const estimate = { bedtime: "23:40", wake: "07:10", minutes: 450 };
  assert.deepEqual(open.nights, [{ day, estimate, confirmed: null }]);
  assert.deepEqual(open.averages, { confirmedNights: 0, minutes: null, bedtime: null, wake: null, quality: null });
  assert.equal(open.today, today);
  const nightsOf = async () => (await rows("SELECT count(*)::int AS count FROM activity.sleep_nights WHERE user_id=$1", [other]))[0].count;
  assert.equal(await nightsOf(), 0);

  const confirm = async args => (await writer.call("confirm_sleep", args));
  for (const bad of [{ day, bedtime: "23:40" }, { day, bedtime: "7:00", wake: "08:00" }, { day, bedtime: "23:40", wake: "07:00", quality: 0 },
    { day: "2020-01-01", bedtime: "23:40", wake: "07:00" }, { day, bedtime: "07:00", wake: "07:10" }])
    assert.ok((await confirm(bad)).isError, JSON.stringify(bad));
  assert.equal(await nightsOf(), 0);
  const first = await confirm({ day, bedtime: "23:55", wake: "07:10", quality: 4 });
  assert.deepEqual(first.structuredContent, { day, bedtime: "23:55", wake: "07:10", minutes: 435, quality: 4 });
  // Correcting only the times keeps the rating; null removes it.
  assert.equal((await confirm({ day, bedtime: "00:10", wake: "07:10" })).structuredContent.quality, 4);
  const done = await read(reader, { nights: 7 });
  assert.deepEqual(done.nights, [{ day, estimate, confirmed: { bedtime: "00:10", wake: "07:10", minutes: 420, quality: 4 } }]);
  assert.deepEqual(done.averages, { confirmedNights: 1, minutes: 420, bedtime: "00:10", wake: "07:10", quality: 4 });
  assert.equal((await confirm({ day, bedtime: "00:10", wake: "07:10", quality: null })).structuredContent.quality, null);
  assert.ok(!(await read(foreign, { nights: 90 })).nights.some(night => night.confirmed?.bedtime === "00:10"));
  const inventory = (await reader.call("get_data_inventory")).structuredContent.items.find(item => item.source === "sleep");
  assert.deepEqual(inventory, { source: "sleep", unit: "confirmed nights by wake-up day", count: 1, days: 1, firstDay: day, lastDay: day, details: { rated: 0 } });
});

test("Notion does not receive sleep confirmation without an explicit choice", async () => {
  const { defaultNotionScopes, connectionPermissions } = await import("../../dist/src/domains/notion/permissions.js");
  assert.ok(!defaultNotionScopes.includes("sleep:write"));
  const saved = process.env.DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID;
  process.env.DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID = "fixture-source";
  try {
    const legacy = { command_source_id: "fixture-source", command_permission_source_id: null, command_scopes: null, command_permission_revision: null };
    const { selected } = connectionPermissions(legacy, { boostcamp: true });
    assert.ok(selected.includes("pages:read"));
    assert.ok(!selected.includes("sleep:write"));
  } finally {
    if (saved === undefined) delete process.env.DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID;
    else process.env.DACHO_NOTION_PUBLIC_PAGES_SOURCE_ID = saved;
  }
});

test("exports include sleep and account deletion removes it", async () => {
  const exported = await store.exportSleep(user);
  assert.equal(exported.signals.length, 2);
  assert.equal(exported.nights.length, 2);
  await pool.query("UPDATE identity.user_modules SET boostcamp=false WHERE user_id=$1", [other]);
  assert.equal((await app.inject({ method: "GET", url: "/activity/sleep", headers: otherHeaders })).statusCode, 403);
  await pool.query('DELETE FROM identity."user" WHERE id=$1', [user]);
  for (const table of ["sleep_signals", "sleep_status", "sleep_nights"])
    assert.equal((await rows("SELECT 1 FROM activity." + table + " WHERE user_id=$1")).length, 0);
});
