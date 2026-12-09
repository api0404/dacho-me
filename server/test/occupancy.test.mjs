import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { currentHour, localHour, MySports, ProviderError, retryAt, todayHours, weeklyForecast }
  from "../dist/src/domains/occupancy/mysports.js";

import { recommendTraining } from "../dist/src/domains/occupancy/recommendations.js";

const current = {
  startTime: "2026-12-04T18:00:00.000+01:00[Europe/Vienna]",
  endTime: "2026-12-04T19:00:00.000+01:00[Europe/Vienna]",
  current: true, percentage: 64,
};
const now = Date.parse("2026-12-04T17:15:00Z");
const scope = { tenant: "gympod", external_id: "1215948360", time_zone: "Europe/Vienna" };

test("today requires current=true and verifies the slot against the receipt timestamp", () => {
  const parsed = todayHours([current, {
    ...current, current: false, percentage: 5,
    startTime: "2026-12-04T19:00:00.000+01:00[Europe/Vienna]",
    endTime: "2026-12-04T20:00:00.000+01:00[Europe/Vienna]",
  }]);
  assert.equal(currentHour(parsed, now).percentage, 64);
  assert.equal(currentHour(parsed, Date.parse("2026-12-04T18:00:00Z")), null);
  assert.throws(() => todayHours([{ ...current, startTime: "18:00" }]), ProviderError);
});

test("weekly snapshots target future local hours and handle the repeated DST hour", () => {
  const rows = weeklyForecast({ days: { FRIDAY: [
    { startTime: "18:00:00", percentage: 80 }, { startTime: "19:00:00", percentage: 20 },
  ] } }, now, Date.parse("2026-12-04T17:00:00Z"), scope.time_zone);
  assert.deepEqual(rows, [{ start: Date.parse("2026-12-04T18:00:00Z"), percentage: 20 }]);
  const dst = Date.parse("2026-10-24T23:15:00Z");
  const twice = weeklyForecast({ days: { SUNDAY: [{ startTime: "02:00:00", percentage: 16 }] } },
    dst, Date.parse("2026-10-24T23:00:00Z"), scope.time_zone);
  assert.deepEqual(twice.map(row => localHour(row.start, scope.time_zone).hour), [2, 2]);
  assert.notEqual(twice[0].start, twice[1].start);
});

test("gym advice favors going now or the first worthwhile quieter hour, within three hours", () => {
  const local = time => Date.parse("2026-12-07T" + time + ":00+01:00");
  const slots = [
    { start: local("18:00"), baseline: 62, provider: 10 },
    { start: local("19:00"), baseline: null, provider: 47 },
    { start: local("20:00"), baseline: 32, provider: null },
    { start: local("23:00"), baseline: 10, provider: null },
  ];
  const advise = (percentage, bedtime, forecasts = slots) =>
    recommendTraining(forecasts, percentage, local("17:00"), bedtime, scope.time_zone);
  assert.deepEqual(advise(32, "23:00"), { kind: "now" });
  assert.deepEqual(advise(70, "23:00"), { kind: "wait", start: local("19:00"), percentage: 47 });
  assert.deepEqual(advise(70, "20:00"), { kind: "busy" });
  assert.equal(advise(70, null, slots.slice(-1)), null);
  assert.deepEqual(advise(null, "23:00"), { kind: "forecast", start: local("20:00"), percentage: 32 });
  assert.deepEqual(recommendTraining([], 30, local("21:30"), "23:00", scope.time_zone), { kind: "now" });
  assert.deepEqual(recommendTraining([], 30, local("21:31"), "23:00", scope.time_zone), { kind: "bedtime" });
});

test("bedtime uses the gym clock and keeps after-midnight slots with the previous evening", () => {
  const now = Date.parse("2026-12-07T21:40:00Z");
  const start = Date.parse("2026-12-07T23:00:00Z");
  const slots = [{ start, baseline: 24, provider: null }];
  assert.deepEqual(recommendTraining(slots, 68, now, "01:30", scope.time_zone),
    { kind: "wait", start, percentage: 24 });
  assert.deepEqual(recommendTraining([], 68, start, "23:00", scope.time_zone), { kind: "bedtime" });
});

test("server login keeps the session cookie server-side and never follows a redirect", async () => {
  const calls = [];
  const provider = new MySports({}, async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/login")) return new Response(null, { status: 204,
      headers: { "Set-Cookie": "SESSION=fixture; Path=/; Max-Age=600; HttpOnly; Secure" } });
    return Response.json([current]);
  });
  await provider.login("gympod", "fixture", "example");
  assert.equal(provider.hasSession, true);
  assert.deepEqual(await provider.utilization(scope, "v2/today"), [current]);
  assert.equal(calls[0].init.headers.has("Cookie"), false);
  assert.equal(calls[0].init.headers.get("X-Public-Facility-Group"),
    process.env.GYMPOD_PUBLIC_FACILITY_GROUP?.trim() || "BRANDEDAPP-A7719B0E9AF04A0EBDA5B35FB1E3AEE0");
  assert.equal(calls[0].init.headers.get("X-MS-Web-Context"), "");
  assert.equal(calls[0].init.headers.get("X-Nox-Web-Context"), "");
  assert.equal(calls[1].init.headers.get("Cookie"), "SESSION=fixture");
  assert.equal(calls[1].init.headers.has("Authorization"), false);
  assert.equal(calls[1].init.headers.get("X-Public-Facility-Group"), calls[0].init.headers.get("X-Public-Facility-Group"));
  const identity = encodeURIComponent(Buffer.from(`${scope.tenant}:${scope.external_id}`).toString("base64"));
  assert.equal(calls[1].init.headers.get("X-MS-Web-Context"), `/studio/${identity}`);
  assert.equal(calls[1].init.headers.get("X-Nox-Web-Context"), "v=1");
  assert.ok(calls.every(call => call.init.redirect === "manual"));
  assert.equal(retryAt("300", now), now + 300_000);
  assert.equal(retryAt("unrecognized", now), null);
});

const directory = await mkdtemp(join(tmpdir(), "dacho-occupancy-"));
process.env.UPLOAD_DIR = join(directory, "uploads");
process.env.BETTER_AUTH_SECRET = "test-only-gym-occupancy-fixture-with-more-than-32-characters";
process.env.EMAIL_TRANSPORT = "test";
const { db } = await import("../dist/src/shared/database.js");
const { buildApp } = await import("../dist/src/app.js");
const { occupancyHistory, overview, saveForecast, saveObservation, studios } = await import("../dist/src/domains/occupancy/storage.js");
const { startOccupancyScheduler } = await import("../dist/src/domains/occupancy/routes.js");
const { seal } = await import("../dist/src/domains/integrations/connection-store.js");
const { setModules } = await import("../dist/src/domains/identity/modules.js");
const { hashPassword } = await import("../dist/src/shared/security.js");
const app = await buildApp();
after(async () => { await app.close(); db.close(); await rm(directory, { force: true, recursive: true }); });

const writeHeaders = { host: "dacho.me", origin: "https://dacho.me" };
async function signIn(id, role) {
  const email = `${id}@example.test`;
  const password = "local-test-account-password";
  db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
    .run(id, id, email, 1, now, now, role);
  db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
    .run(`credential-${id}`, id, "credential", id, await hashPassword(password), now, now);
  const signedIn = await app.inject({ method: "POST", url: "/auth/sign-in/email", headers: writeHeaders, payload: { email, password } });
  assert.equal(signedIn.statusCode, 200);
  return { ...writeHeaders, cookie: signedIn.cookies.map(item => `${item.name}=${item.value}`).join("; ") };
}

test("only an administrator can save or remove credentials and the response exposes status only", async () => {
  const payload = { username: "member@example.test", password: "provider-test-password" };
  const url = "/admin/occupancy/credentials";
  assert.equal((await app.inject({ method: "PUT", url, headers: writeHeaders, payload })).statusCode, 401);
  assert.equal((await app.inject({ method: "PUT", url, headers: await signIn("viewer-account", "user"), payload })).statusCode, 403);
  const headers = await signIn("provider-admin", "admin");
  const saved = await app.inject({ method: "PUT", url, headers, payload });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().connection.configured, true);
  assert.equal(saved.body.includes(payload.username) || saved.body.includes(payload.password), false);
  assert.equal((await app.inject({ method: "DELETE", url, headers })).json().connection.configured, false);
});

test("the public directory provides studio choices without credentials or raw provider fields", async () => {
  const headers = await signIn("directory-admin", "admin");
  const url = "/admin/occupancy/directory";
  assert.equal((await app.inject({ url, headers: writeHeaders })).statusCode, 401);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (target, init) => {
    assert.equal(new URL(target).pathname, "/nox/public/v1/studios");
    assert.equal(init.headers.get("X-Tenant"), "gympod");
    assert.equal(init.headers.has("Cookie"), false);
    assert.equal(init.headers.has("Authorization"), false);
    return Response.json([
      { id: 1215948360, name: "GYMPOD Enns", zoneId: "Europe/Vienna", address: { city: "Enns", street: "omitted" }, phone: "omitted" },
      { id: "1210016500", name: "GYMPOD Oldenburg", zoneId: "Europe/Berlin", address: { city: "Oldenburg" } },
      { id: "bad", name: "Invalid studio", zoneId: "Europe/Berlin" },
    ]);
  };
  try {
    const result = await app.inject({ url, headers });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.json().studios, [
      { tenant: "gympod", externalId: "1215948360", name: "GYMPOD Enns", timeZone: "Europe/Vienna", city: "Enns" },
      { tenant: "gympod", externalId: "1210016500", name: "GYMPOD Oldenburg", timeZone: "Europe/Berlin", city: "Oldenburg" },
    ]);
    assert.equal(result.body.includes("omitted"), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("bedtime is private per account and can be saved or cleared", async () => {
  const one = await signIn("schedule-one", "admin");
  const two = await signIn("schedule-two", "admin");
  const url = "/training/occupancy/bedtime";
  const save = bedtime => app.inject({ method: "PUT", url, headers: one, payload: { bedtime } });
  const saved = await save("23:00");
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().bedtime, "23:00");
  const other = await app.inject({ url: "/training/occupancy", headers: two });
  assert.equal(other.json().bedtime, null);
  assert.equal((await save("24:00")).statusCode, 400);
  const again = await app.inject({ url: "/training/occupancy", headers: one });
  assert.equal(again.json().bedtime, "23:00");
  assert.equal((await save(null)).json().bedtime, null);
});

test("member-only data stays restricted and observations and forecasts stay separate", async () => {
  assert.equal((await app.inject({ url: "/training/occupancy", headers: { host: "dacho.me" } })).statusCode, 401);
  assert.equal((await app.inject({ url: "/admin/occupancy", headers: { host: "dacho.me" } })).statusCode, 401);
  const id = Number(db.prepare(`INSERT INTO occupancy_studios
    (connection_id,tenant,external_id,name,time_zone,enabled,shared)
    VALUES ('mysports','gympod','1215948360','Enns','Europe/Vienna',1,0)`).run().lastInsertRowid);
  const studio = studios().find(row => row.id === id);
  const parsed = todayHours([current])[0];
  saveObservation(studio, now, parsed);
  saveObservation(studio, now + 1, { ...parsed, percentage: 70 });
  saveForecast(studio, now, [{ start: parsed.end, percentage: 20 }]);
  assert.equal(overview("viewer", false, now).studio, null);
  assert.equal(overview("admin", true, now).studio, null);
  db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
    .run("admin", "Admin", "admin@example.test", 1, now, now, "admin");
  db.prepare("INSERT INTO occupancy_preferences VALUES (?,?)").run("admin", id);
  const visible = overview("admin", true, now);
  assert.equal(visible.state, "valid");
  assert.equal(visible.latest.percentage, 64);
  assert.equal(visible.observed[0].samples, 1);
  assert.equal(visible.forecasts[0].provider, 20);
  assert.equal(overview("admin", true, now + 20 * 60_000).state, "stale");
  saveObservation(studio, now + 30 * 60_000, null);
  assert.equal(overview("admin", true, now + 30 * 60_000).state, "missing");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM occupancy_observations").get().count, 1);
});

test("cold-start forecasts yield to studio observations and stop after a sufficiently covered week", () => {
  const cutoff = Date.parse("2026-12-08T11:15:00Z");
  const target = Date.parse("2026-12-08T12:00:00Z");
  const gap = target + 9 * 3_600_000;
  const id = Number(db.prepare(`INSERT INTO occupancy_studios
    (connection_id,tenant,external_id,name,time_zone,enabled,shared)
    VALUES ('mysports','gympod','1210044500','Forecast fixture','Europe/Vienna',1,1)`).run().lastInsertRowid);
  db.prepare("UPDATE occupancy_preferences SET studio_id=? WHERE user_id='admin'").run(id);
  const studio = studios().find(row => row.id === id);
  saveForecast(studio, cutoff, [{ start: target, percentage: 90 }, { start: gap, percentage: 80 }]);
  const forecast = start => {
    const slot = overview("admin", true, cutoff).forecasts.find(slot => slot.start === start);
    return slot?.baseline ?? slot?.provider ?? null;
  };
  assert.equal(forecast(target), 90);

  const insert = db.prepare(`INSERT INTO occupancy_observations
    (studio_id,poll_slot,sampled_at,hour_start,hour_end,percentage) VALUES (?,?,?,?,?,?)`);
  const seed = (hourStart, percentages) => {
    for (const [index, pct] of percentages.entries()) {
      const sampledAt = hourStart + index * 300_000;
      insert.run(id, sampledAt / 300_000, sampledAt, hourStart, hourStart + 3_600_000, pct);
    }
  };
  const lastWeek = target - 7 * 86_400_000;
  seed(lastWeek, [10, 10, 10, 10, 50, 50, 50, 50]);
  assert.equal(forecast(target), 30);
  assert.equal(forecast(gap), 80);

  for (let day = 0; day < 7; day++)
    for (let hour = 1; hour <= 5; hour++)
      seed(lastWeek + day * 86_400_000 + hour * 3_600_000, Array(8).fill(40));
  assert.equal(forecast(target), 30);
  assert.equal(forecast(gap), null);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM occupancy_provider_forecasts WHERE studio_id=?").get(id).count, 2);
});

test("history protects unshared gyms and compares completed readings with as-of forecasts", async () => {
  const id = Number(db.prepare(`INSERT INTO occupancy_studios
    (connection_id,tenant,external_id,name,time_zone,enabled,shared)
    VALUES ('mysports','gympod','1210044501','History fixture','Europe/Vienna',1,0)`).run().lastInsertRowid);
  const target = Date.parse("2026-10-25T00:00:00Z");
  const studio = studios().find(row => row.id === id);
  const hour = 3_600_000;
  const seed = (start, percentage, count) => {
    for (let index = 0; index < count; index++)
      saveObservation(studio, start + index * 300_000, { start, end: start + hour, percentage });
  };
  seed(target - 7 * 24 * hour, 10, 8);
  seed(target, 0, 8);
  seed(target + hour, 60, 2);
  saveForecast(studio, target - hour, [{ start: target, percentage: 30 }]);
  saveForecast(studio, target - 20 * 60_000, [{ start: target, percentage: 70 }]);

  const url = `/training/occupancy/history?studioId=${id}&date=2026-10-25`;
  assert.equal((await app.inject({ url, headers: writeHeaders })).statusCode, 401);
  const viewer = await signIn("history-viewer", "user");
  assert.equal((await app.inject({ url, headers: viewer })).statusCode, 403);
  setModules("history-viewer", { boostcamp: true });
  assert.equal((await app.inject({ url, headers: viewer })).statusCode, 404);
  const admin = await signIn("history-admin", "admin");
  assert.equal((await app.inject({ url: url + "&lead=5", headers: admin })).statusCode, 400);
  const response = await app.inject({ url, headers: admin });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "private, no-store");
  const result = occupancyHistory(id, true, "2026-10-25", 55, target + 3 * hour);
  assert.equal(result.slots.length, 25);
  assert.deepEqual(result.slots.find(row => row.start === target),
    { start: target, recorded: 0, samples: 8, model: 10, provider: 30, error: 10 });
  assert.equal(result.slots.find(row => row.start === target + hour).error, null);
  assert.deepEqual(result.score, { hours: 1, mae: 10, rmse: 10, bias: 10 });

  const exportUrl = `/training/occupancy/export?studioId=${id}&from=2026-10-25&to=2026-10-26`;
  assert.equal((await app.inject({ url: exportUrl, headers: viewer })).statusCode, 404);
  assert.equal((await app.inject({ url: exportUrl.replace("2026-10-26", "2026-10-24"), headers: admin })).statusCode, 400);
  const exported = await app.inject({ url: exportUrl, headers: admin });
  assert.equal(exported.statusCode, 200);
  assert.equal(exported.headers["cache-control"], "private, no-store");
  assert.match(exported.headers["content-disposition"], /attachment;.*\.json/);
  const data = exported.json();
  assert.equal(data.hours.length, 49);
  assert.equal(data.modelSource, "reconstructed");
  assert.equal(data.leadMinutes, 55);
  assert.deepEqual(data.hours.find(row => row.start === new Date(target).toISOString()),
    { start: new Date(target).toISOString(), actualPercentage: 0, modelPercentage: 10, samples: 8 });
  assert.equal(data.hours.at(-1).actualPercentage, null);
});

test("own forecasts are immutable per poll and exported separately from reconstructed values", async () => {
  const id = Number(db.prepare(`INSERT INTO occupancy_studios
    (connection_id,tenant,external_id,name,time_zone,enabled,shared)
    VALUES ('mysports','gympod','1210044502','Snapshot fixture','Europe/Vienna',1,1)`).run().lastInsertRowid);
  const studio = studios().find(row => row.id === id);
  const hour = 3_600_000, poll = 300_000;
  const target = Date.parse("2026-10-19T12:00:00Z");
  const previous = target - 7 * 24 * hour;
  const sample = (start, issued, percentage) => saveObservation(studio, issued,
    { start, end: start + hour, percentage });
  for (let i = 0; i < 8; i++) {
    sample(previous - hour, previous - hour + i * poll, 20);
    sample(previous, previous + i * poll, 40);
  }
  const issued = target - 55 * 60_000;
  sample(target - hour, issued, 60);
  sample(target - hour, issued + 1, 100);
  sample(target - hour, issued + poll, 30);
  const snapshots = db.prepare(`SELECT issued_at,percentage,model_version FROM occupancy_model_forecasts
    WHERE studio_id=? AND target_start=? ORDER BY issued_at`).all(id, target);
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0].issued_at, issued);
  assert.equal(snapshots[0].model_version, "1");
  assert.ok(snapshots[0].percentage > snapshots[1].percentage);
  for (let i = 0; i < 8; i++) sample(target, target + i * poll, 50);
  // A later poll must not modify the earlier snapshot.
  assert.deepEqual(db.prepare(`SELECT issued_at,percentage,model_version FROM occupancy_model_forecasts
    WHERE studio_id=? AND target_start=? ORDER BY issued_at`).all(id, target), snapshots);
  const history = occupancyHistory(id, true, "2026-10-19", 55, target + 2 * hour);
  const archived = history.archivedForecasts.find(row => row.targetStart === target);
  assert.equal(archived.issuedAt, issued);
  assert.equal(archived.percentage, snapshots[0].percentage);
  assert.equal(archived.error, snapshots[0].percentage - 50);
  assert.equal(history.archivedScores[0].modelVersion, "1");
  const headers = await signIn("snapshot-admin", "admin");
  const exported = await app.inject({ url: `/training/occupancy/export?studioId=${id}&from=2026-10-19&to=2026-10-19`, headers });
  assert.equal(exported.statusCode, 200);
  const data = exported.json();
  assert.equal(data.modelSource, "reconstructed");
  assert.equal(data.snapshotsIncluded, true);
  assert.equal(data.forecastSnapshots.filter(row => row.targetStart === new Date(target).toISOString()).length, 2);
  assert.equal(data.archivedForecasts.find(row => row.targetStart === new Date(target).toISOString()).issuedAt,
    new Date(issued).toISOString());
  const large = await app.inject({ url: `/training/occupancy/export?studioId=${id}&from=2026-10-01&to=2026-11-01`, headers });
  assert.equal(large.statusCode, 200);
  assert.equal(large.json().forecastSnapshots, null);
  assert.equal(large.json().snapshotsIncluded, false);
});

test("the collection job signs in, stores encrypted session state and archives the weekly forecast", async () => {
  db.prepare("DELETE FROM occupancy_studios").run();
  const id = Number(db.prepare(`INSERT INTO occupancy_studios
    (connection_id,tenant,external_id,name,time_zone,enabled,shared)
    VALUES ('mysports','gympod','1215948360','Enns','Europe/Vienna',1,0)`).run().lastInsertRowid);
  const originalFetch = globalThis.fetch;
  const slot = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const next = localHour(slot + 3_600_000, scope.time_zone);
  const at = String(next.hour).padStart(2, "0");
  const until = String((next.hour + 1) % 24).padStart(2, "0");
  const calls = [];
  const credentials = { username: "scheduler@example.test", password: "not-a-real-password" };
  db.prepare("UPDATE occupancy_connections SET credential_secret=? WHERE id='mysports'").run(
    seal("global:occupancy:mysports", "member-credentials", JSON.stringify(credentials)));
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path === "/login") {
      assert.deepEqual(JSON.parse(init.body), credentials);
      return new Response(null, { status: 204,
        headers: { "Set-Cookie": "SESSION=scheduler-fixture; Path=/; HttpOnly; Secure" } });
    }
    assert.equal(init.headers.get("Cookie"), "SESSION=scheduler-fixture");
    if (path.endsWith("/reveal")) return Response.json({ value: true });
    if (path.endsWith("/today")) return Response.json([{
      startTime: new Date(slot).toISOString(), endTime: new Date(slot + 3_600_000).toISOString(),
      current: true, percentage: 44,
    }]);
    assert.ok(path.endsWith("/historic/week"));
    return Response.json({ days: { [next.weekday]: [{ startTime: `${at}:00:00`, endTime: `${until}:00:00`, percentage: 19 }] } });
  };
  try {
    await startOccupancyScheduler()();
    const row = db.prepare("SELECT session_secret,state,last_success FROM occupancy_connections").get();
    assert.ok(row.session_secret && !row.session_secret.includes("scheduler-fixture"));
    assert.equal(row.state, "connected");
    assert.ok(row.last_success);
    assert.deepEqual(calls.map(path => path.split("/").at(-1)), ["login", "reveal", "today", "week"]);
    assert.equal(db.prepare("SELECT percentage FROM occupancy_observations WHERE studio_id=?").get(id).percentage, 44);
    assert.equal(db.prepare(`SELECT percentage FROM occupancy_provider_forecasts
      WHERE studio_id=? ORDER BY target_start LIMIT 1`).get(id).percentage, 19);
    await startOccupancyScheduler()();
    assert.equal(calls.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
