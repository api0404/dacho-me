import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";

let fixture, app, owner, other, disabled;
const intakePath = "/integrations/owntracks";
const base = Date.parse("2026-01-03T11:00:00Z") / 1000;
const location = (tst, lat = 42) => ({ _type: "location", tst, lat, lon: 12, acc: 3, batt: 77 });

before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  for (const [id, grants] of [["owner", true], ["other", true], ["disabled", false]]) {
    await seedAccount(fixture.pool, id, { places: grants });
  }
  await fixture.pool.query(`UPDATE identity."user" SET calendar_timezone='UTC' WHERE id IN ('owner','other')`);
  owner = (await signIn(app, "owner@example.test")).headers;
  other = (await signIn(app, "other@example.test")).headers;
  disabled = (await signIn(app, "disabled@example.test")).headers;
});
after(() => fixture?.close());

const send = (method, url, headers, payload) => app.inject({ method, url, headers, payload });
async function ok(method, url, headers, payload, status = 200) {
  const response = await send(method, url, headers, payload);
  assert.equal(response.statusCode, status, response.body);
  return response.body ? response.json() : null;
}
const device = (headers, details = {}) => ok("POST", "/places/devices", headers,
  { name: "Synthetic tracker", tracker: "TS", timezone: "UTC", ...details }, 201);
const basic = ({ username, password }) => "Basic " + Buffer.from(username + ":" + password).toString("base64");
const intake = (configuration, payload, headers = {}) => send("POST", intakePath,
  { host, "x-forwarded-proto": "https", authorization: basic(configuration), ...headers }, payload);
async function report(configuration, payload) {
  const response = await intake(configuration, payload);
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}
const events = async user => (await fixture.pool.query(`
  SELECT device_id,kind,extract(epoch from stamp)::int AS stamp,lat
  FROM places.events WHERE user_id=$1 ORDER BY stamp,id
`, [user])).rows;

test("R5 scopes OwnTracks reports and device management to the host, credential, module, and tenant", async () => {
  const { device: tracker, configuration } = await device(owner);
  const { configuration: foreign } = await device(other);
  const row = location(base);
  assert.equal((await intake(configuration, row, { host: "dacho.me" })).statusCode, 404);
  assert.equal((await intake(configuration, row, { "x-forwarded-proto": "http" })).statusCode, 403);
  const invalid = await intake({ ...configuration, password: foreign.password }, row);
  assert.equal(invalid.statusCode, 401);
  assert.match(invalid.headers["www-authenticate"], /^Basic /);
  assert.equal((await send("GET", "/places/config", { host })).statusCode, 401);
  assert.equal((await send("GET", "/places/config", disabled)).statusCode, 403);
  assert.equal((await send("POST", "/places/devices", disabled, { name: "X", tracker: "TS" })).statusCode, 403);
  assert.equal((await send("POST", "/places/devices/" + tracker.id + "/rotate", other, {})).statusCode, 404);
  assert.equal((await send("DELETE", "/places/devices/" + tracker.id, other)).statusCode, 404);
  assert.deepEqual(await events("owner"), []);
  assert.deepEqual(await events("other"), []);
  await report(configuration, row);
  await report(foreign, { ...row, lat: 43 });
  const denied = await send("GET", "/places/measurements?from=2026-01-03&to=2026-01-03&device=" + tracker.id, other);
  assert.equal(denied.statusCode, 200, denied.body);
  assert.deepEqual(denied.json(), { items: [], next: null });
  const ownerData = await ok("GET", "/places/measurements?from=2026-01-03&to=2026-01-03&device=" + tracker.id, owner);
  assert.equal(ownerData.items.length, 1);
  assert.equal(ownerData.items[0].lat, 42);

  const rotated = await ok("POST", "/places/devices/" + tracker.id + "/rotate", owner, {});
  assert.equal(rotated.device.id, tracker.id);
  assert.notEqual(rotated.configuration.password, configuration.password);
  assert.equal((await intake(configuration, location(base + 60))).statusCode, 401);
  await report(rotated.configuration, location(base + 60));
  await fixture.pool.query("UPDATE identity.user_modules SET places=false WHERE user_id='owner'");
  assert.equal((await intake(rotated.configuration, location(base + 90))).statusCode, 401);
  assert.equal((await send("GET", "/places/config", owner)).statusCode, 403);
  await fixture.pool.query("UPDATE identity.user_modules SET places=true WHERE user_id='owner'");
  await ok("DELETE", "/places/devices/" + tracker.id, owner, undefined, 204);
  assert.equal((await intake(rotated.configuration, location(base + 90))).statusCode, 401);
  assert.deepEqual((await events("owner")).map(x => x.stamp), [base, base + 60]);
  assert.deepEqual((await events("other")).map(x => x.lat), [43]);
});

test("R5 handles linked sources and out-of-order backfill without allowing deleted ranges to resurrect", async () => {
  const primary = await device(owner);
  const foreign = await device(other);
  const source = { sourceKind: "shortcut", linkedDeviceId: primary.device.id };
  assert.equal((await send("POST", "/places/devices", other,
    { name: "Foreign link", tracker: "SC", ...source })).statusCode, 404);
  const shortcut = await device(owner, source);
  assert.equal(shortcut.device.linkedDeviceId, primary.device.id);
  assert.equal(shortcut.configuration.cmd, false);
  assert.equal((await send("PUT", "/places/devices/" + shortcut.device.id + "/sync", owner,
    { enabled: true, queue: true })).statusCode, 400);
  assert.equal((await send("PUT", "/places/devices/" + primary.device.id + "/source", owner,
    { sourceKind: "shortcut", linkedDeviceId: null })).statusCode, 409);

  const earlier = base - 86400;
  const deleted = base + 86400;
  const after = base + 2 * 86400;
  const zone = await ok("POST", "/places/zones", owner, {
    name: "Linked visit", category: "Home", lat: 42, lon: 12, radius: 150, color: "#123456",
    icon: "home", notes: "", enabled: true, sync: false, commute: false,
  }, 201);
  await report(primary.configuration, [location(after, 40), location(deleted), location(earlier, 40)]);
  await report(shortcut.configuration, location(deleted + 600));
  await report(foreign.configuration, location(deleted + 20, 44));
  await report(primary.configuration, location(earlier, 40));
  const history = await ok("GET", "/places/history?from=2026-01-02&to=2026-01-05&device=" + primary.device.id, owner);
  assert.equal(history.sampleCount, 3);
  const day = "?from=2026-01-04&to=2026-01-04&zone=" + zone.id;
  const combined = (await ok("GET", "/places/days" + day, owner)).days.flatMap(x => x.items);
  assert.deepEqual(combined.map(({ zoneId, start, end, deviceId }) => [zoneId, start, end, deviceId]),
    [[zone.id, deleted * 1000, (deleted + 600) * 1000, primary.device.id]]);
  const primaryOnly = await ok("GET", "/places/days" + day + "&device=" + primary.device.id, owner);
  assert.deepEqual(primaryOnly.days, []);
  const raw = await ok("GET", "/places/measurements?from=2026-01-04&to=2026-01-04", owner);
  assert.deepEqual(raw.items.map(x => x.device_id), [shortcut.device.id, primary.device.id]);
  await ok("DELETE", "/places/zones/" + zone.id, owner, undefined, 204);
  const range = { all: false, from: "2026-01-04", to: "2026-01-04" };
  assert.deepEqual(await ok("DELETE", "/places/history", owner, range), { deleted: 2 });
  await Promise.all([
    report(primary.configuration, [location(deleted), location(deleted + 3600, 48)]),
    report(shortcut.configuration, location(deleted + 600)),
    ok("DELETE", "/places/history", owner, range),
  ]);
  assert.deepEqual((await events("owner")).filter(x => x.device_id === primary.device.id)
    .map(x => [x.stamp, x.lat]), [[earlier, 40], [after, 40]]);
  assert.ok((await events("other")).some(x => x.stamp === deleted + 20));
  const rotated = await ok("POST", "/places/devices/" + primary.device.id + "/rotate", owner, {});
  await report(rotated.configuration, location(deleted + 21));
  const fresh = await device(owner);
  await report(fresh.configuration, location(deleted + 22));
  assert.equal((await fixture.pool.query("SELECT 1 FROM places.deleted_ranges WHERE user_id='owner'")).rowCount, 1);
  const midnight = Date.parse("2026-01-04T00:00:00Z") / 1000;
  assert.ok(!(await events("owner")).some(x => x.stamp >= midnight && x.stamp < midnight + 86400));
});

test("History days keep nights whole, page backwards and do not count an implausible journey as travel", async () => {
  await seedAccount(fixture.pool, "days", { places: true });
  await fixture.pool.query(`UPDATE identity."user" SET calendar_timezone='UTC' WHERE id='days'`);
  const { headers } = await signIn(app, "days@example.test");
  const { configuration } = await device(headers);
  const zone = (name, lat) => ok("POST", "/places/zones", headers, { name, category: "Home", lat, lon: 12, radius: 100,
    color: "#123456", icon: "home", notes: "", enabled: true, sync: false, commute: false }, 201);
  const [flat, office] = [await zone("Garden Flat", 42), await zone("Example Office", 42.02)];
  const cross = (event, stamp, target) => ({ _type: "transition", event, tst: stamp, wtst: target.waypoint_stamp, desc: target.waypoint_name });
  const at = (day, hour, minute = 0) => Date.UTC(2026, 1, day, hour, minute) / 1000;
  await report(configuration, [
    cross("enter", at(2, 20), flat), cross("leave", at(3, 7), flat),
    // About two kilometres in 70 minutes, then back in six.
    cross("enter", at(3, 8, 10), office), cross("leave", at(3, 12), office),
    cross("enter", at(3, 12, 6), flat), cross("leave", at(3, 18), flat)]);

  const single = await ok("GET", "/places/days?from=2026-02-03&to=2026-02-03", headers);
  assert.equal(single.next, null);
  const [tuesday] = single.days;
  assert.deepEqual(tuesday.items.map(x => [x.kind, x.zoneId ?? null, (x.end - x.start) / 60_000]), [
    ["unclear", null, 30 * 60], ["visit", flat.id, 354], ["travel", null, 6], ["visit", office.id, 230], ["unclear", null, 70]]);
  assert.deepEqual([tuesday.items[4].before, tuesday.items[4].after, tuesday.items[4].whole], [flat.id, office.id, true]);
  assert.equal(tuesday.items[0].continues, true, "The next evidence is outside the days read");
  assert.equal(tuesday.carry.start, at(2, 20) * 1000, "The night is known from the day before");
  assert.equal(tuesday.totals.travel, 6 * 60_000);

  const history = await ok("GET", "/places/history?from=2026-02-03&to=2026-02-03", headers);
  assert.equal(history.mobility.tripCount, 2);
  assert.equal(history.mobility.travelDuration, 6 * 60_000);
  assert.equal(history.totals.movement, 6 * 60_000);
  assert.deepEqual(history.mobility.pairs.map(x => [x.from, x.count]), [["Example Office", 1]]);

  const range = "/places/days?from=2026-01-25&to=2026-02-05";
  const first = await ok("GET", range, headers), second = await ok("GET", range + "&offset=" + first.next, headers);
  assert.equal(first.next, 7);
  assert.equal(second.next, null);
  assert.deepEqual([...first.days, ...second.days].map(x => x.day),
    Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, 1, 5 - index)).toISOString().slice(0, 10)));
  const monday = first.days.find(x => x.day === "2026-02-02");
  assert.equal(monday.items[0].end, at(3, 7) * 1000);
  // With a filter, empty days are skipped, also when the match is on a later page.
  const filtered = await ok("GET", "/places/days?from=2026-01-25&to=2026-02-20&zone=" + office.id, headers);
  assert.deepEqual(filtered.days.map(x => [x.day, x.items.map(item => item.kind)]), [["2026-02-03", ["travel", "visit"]]]);
  assert.equal((await send("GET", range + "&offset=-1", headers)).statusCode, 400);
});

test("Rough locations say where someone probably was without becoming visits", async () => {
  await seedAccount(fixture.pool, "rough", { places: true });
  await fixture.pool.query(`UPDATE identity."user" SET calendar_timezone='UTC' WHERE id='rough'`);
  const { headers } = await signIn(app, "rough@example.test");
  const { configuration } = await device(headers);
  const flat = await ok("POST", "/places/zones", headers, { name: "Garden Flat", category: "Home", lat: 42, lon: 12, radius: 100,
    color: "#123456", icon: "home", notes: "", enabled: true, sync: false, commute: false }, 201);
  const at = (day, hour, minute = 0) => Date.UTC(2026, 1, day, hour, minute) / 1000;
  const fix = (tst, lat, acc) => ({ _type: "location", tst, lat, lon: 12, acc });
  // 42.0015 is about 170 metres from the centre: outside the zone, but within reach of the reported accuracy.
  await report(configuration, [fix(at(2, 16), 42, 10), fix(at(2, 16, 10), 42, 10), fix(at(2, 16, 20), 42, 10),
    fix(at(2, 22), 42.0015, 150), fix(at(3, 3), 42.0015, 150), fix(at(3, 8), 42.0015, 150), fix(at(3, 12), 42.3, 150)]);

  const [day] = (await ok("GET", "/places/days?from=2026-02-03&to=2026-02-03", headers)).days;
  assert.deepEqual([day.carry.kind, day.carry.zoneId, day.carry.start, day.carry.end, day.carry.samples],
    ["likely", flat.id, at(2, 16, 20) * 1000, at(3, 8) * 1000, 3]);
  assert.deepEqual([day.totals.places, day.totals.likely], [0, 8 * 3_600_000]);
  const history = await ok("GET", "/places/history?from=2026-02-03&to=2026-02-03", headers);
  assert.equal(history.likelyDuration, 8 * 3_600_000);
  assert.equal(history.totals.known, 0);
  assert.equal(history.spans.filter(x => x.likelyZoneId).every(x => x.likelyZoneId === flat.id && x.type === "uncertain"), true);
  assert.equal(history.periods.count, 0, "Probable time is not a visit");
});

test("R5 sends and confirms only an account’s geofences, including removal after device acknowledgement", async () => {
  const tracker = await device(owner, { sync: true });
  const foreign = await device(other, { sync: true });
  const zone = await ok("POST", "/places/zones", owner, {
    name: "Fixture zone", category: "Home", lat: 42, lon: 12, radius: 150, color: "#123456",
    icon: "home", notes: "", enabled: true, sync: true, commute: false,
  }, 201);
  const exported = await ok("GET", "/places/zones/owntracks", owner);
  assert.equal(exported.waypoints.length, 1);
  assert.deepEqual((await ok("GET", "/places/zones/owntracks", other)).waypoints, []);
  assert.equal((await send("DELETE", "/places/zones/" + zone.id, other)).statusCode, 404);
  const commands = await report(tracker.configuration, location(base + 240));
  assert.deepEqual(commands, [{ _type: "cmd", action: "setWaypoints", waypoints: exported }]);
  assert.deepEqual(await report(foreign.configuration, location(base + 240)), []);
  const get = async () => (await ok("GET", "/places/devices", owner)).devices.find(d => d.id === tracker.device.id);
  assert.equal((await get()).syncVerified, null);
  const waypoint = exported.waypoints[0];
  await report(tracker.configuration, { ...exported, waypoints: [{ ...waypoint, rad: 300 }] });
  assert.equal((await get()).syncVerified, null);
  await report(tracker.configuration, exported);
  assert.ok((await get()).syncVerified > 0);
  await ok("DELETE", "/places/zones/" + zone.id, owner, undefined, 204);
  assert.equal((await get()).syncRemovals, 1);
  await ok("PUT", "/places/devices/" + tracker.device.id + "/sync", owner, { enabled: true, queue: true, remove: true });
  const removal = await report(tracker.configuration, location(base + 300));
  assert.deepEqual(removal[0].waypoints.waypoints.map(({ desc, lat, lon }) => ({ desc, lat, lon })),
    [{ desc: waypoint.desc, lat: -1000000, lon: -1000000 }]);
  await report(tracker.configuration, exported);
  assert.equal((await get()).syncVerified, null);
  await report(tracker.configuration, { _type: "waypoints", waypoints: [] });
  assert.ok((await get()).syncVerified > 0);
  assert.equal((await get()).syncRemovals, 0);
  assert.deepEqual((await ok("GET", "/places/zones/owntracks", owner)).waypoints, []);
});

test("R5 keeps exports secret-free and tile requests account-scoped, bounded, and free of private headers", async t => {
  const tracker = await device(owner);
  const exported = await send("GET", "/places/export?format=json", owner);
  assert.equal(exported.statusCode, 200, exported.body);
  assert.match(exported.headers["cache-control"], /no-store/);
  assert.equal(exported.headers["referrer-policy"], "no-referrer");
  assert.doesNotMatch(exported.body, /credential_hash|password|token/);
  assert.ok(!exported.body.includes(tracker.configuration.password));
  assert.ok(!exported.body.includes("Foreign link"));
  const csv = await send("GET", "/places/export?format=csv", other);
  assert.match(csv.headers["content-disposition"], /dacho-places.csv/);
  assert.ok(!csv.body.includes(tracker.device.id));
  assert.equal((await send("GET", "/places/export", { ...owner, host: "dacho.me" })).statusCode, 404);

  const calls = [];
  const png = Buffer.from([137,80,78,71,13,10,26,10,0]);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return new URL(url).pathname.endsWith("/1.png")
      ? new Response(null, { status: 429, headers: { "Retry-After": "9" } })
      : new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=60" } });
  });
  const tile = (headers, y = 0) => send("POST", "/places/map-tiles", headers, { z: 2, x: 0, y });
  const ref = { ...owner, referer: "https://app.dacho.me/places" };
  assert.equal((await tile(ref)).statusCode, 403);
  for (const headers of [owner, other])
    await ok("PUT", "/places/settings", headers, { timezone: "UTC", retentionDays: null, streetMap: true });
  assert.equal((await tile({ ...ref, referer: "https://app.dacho.me/places?private=1" })).statusCode, 403);
  assert.equal((await tile({ host, origin: "https://app.dacho.me" })).statusCode, 401);
  assert.equal(calls.length, 0);
  const image = await tile(ref);
  assert.equal(image.statusCode, 200, image.body);
  assert.deepEqual(image.rawPayload, png);
  assert.match(image.headers["cache-control"], /no-store/);
  assert.ok(Number(image.headers["x-places-tile-ttl"]) > 0);
  assert.equal((await tile(ref)).statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal((await tile({ ...other, referer: ref.referer })).statusCode, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://tile.openstreetmap.org/2/0/0.png");
  assert.deepEqual([...calls[0].init.headers.keys()].sort(), ["accept", "referer", "user-agent"]);
  assert.equal(calls[0].init.headers.get("referer"), ref.referer);
  assert.equal(calls[0].init.redirect, "error");
  assert.equal((await tile(ref, 1)).statusCode, 429);
  const paused = await tile(ref, 2);
  assert.equal(paused.statusCode, 429);
  assert.ok(Number(paused.headers["retry-after"]) > 0);
  assert.equal(calls.length, 3);
  assert.equal((await tile(ref)).statusCode, 200);
});

test("Configured Places activity rules respect module grants and create one editable activity per visit", async () => {
  await seedAccount(fixture.pool,"activity-rules",{places:true,boostcamp:true});
  await seedAccount(fixture.pool,"activity-rules-other",{places:true,boostcamp:true});
  const headers=(await signIn(app,"activity-rules@example.test")).headers;
  const foreign=(await signIn(app,"activity-rules-other@example.test")).headers;
  const zone=await ok("POST","/places/zones",headers,{name:"Synthetic court",category:"Leisure",lat:41,lon:12,radius:150,color:"#123456",icon:"leisure",notes:"",enabled:true,sync:false,commute:false},201);
  const rule={zoneId:zone.id,sport:"Volleyball",minimumMinutes:30,maximumMinutes:240,enabled:true};
  const base="/training/sports";
  assert.equal((await send("PUT",base+"/place-rules",foreign,rule)).statusCode,404);
  assert.equal((await send("GET",base+"/place-rules",owner)).statusCode,403);
  await ok("PUT",base+"/place-rules",headers,rule);
  assert.equal((await ok("GET",base+"/place-rules",headers)).rules[0].sport,"Volleyball");
  const now=Math.floor(Date.now()/1000);
  await fixture.pool.query("UPDATE physical_activity.place_rules SET active_from=to_timestamp($2) WHERE user_id=$1",["activity-rules",now-14400]);
  const tracker=await device(headers);
  await report(tracker.configuration,[location(now-10800,41),location(now-7200,41),location(now-6900,40)]);
  const {items}=await ok("GET",base+"/place-suggestions",headers);
  assert.equal(items.length,1);assert.equal(items[0].sport,"Volleyball");assert.equal(items[0].durationSeconds,3600);
  assert.equal((await ok("GET",base+"/place-suggestions",foreign)).items.length,0);
  assert.equal((await send("POST",base+"/place-suggestions/decision",foreign,{key:items[0].key,decision:"confirmed"})).statusCode,409);
  const requests=await Promise.all([send("POST",base+"/place-suggestions/decision",headers,{key:items[0].key,decision:"confirmed"}),send("POST",base+"/place-suggestions/decision",headers,{key:items[0].key,decision:"confirmed"})]);
  assert.deepEqual(requests.map(r=>r.statusCode).sort(),[200,409]);
  const id=requests.find(r=>r.statusCode===200).json().id;
  const recorded=await ok("GET",base+"/"+id,headers);
  assert.equal(recorded.durationSeconds,3600);assert.equal(recorded.source,"places");assert.equal(recorded.origin,"manual");assert.equal(recorded.rpe,null);
  assert.equal((await ok("GET",base+"/place-suggestions",headers)).items.length,0);
  await ok("DELETE",base+"/"+id,headers);
  assert.equal((await ok("GET",base+"/place-suggestions",headers)).items.length,0);
  await ok("DELETE",base+"/place-rules/"+zone.id,headers);
  assert.equal((await ok("GET",base+"/place-rules",headers)).rules.length,0);
});
