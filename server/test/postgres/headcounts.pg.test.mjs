import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { host, seedAccount, signIn } from "./accounts.mjs";

let fixture, app, owner, other, trainingOnly;
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  for (const [id, places] of [["owner", true], ["other", true], ["trainingonly", false]]) {
    await seedAccount(fixture.pool, id, { places, boostcamp: true });
  }
  owner = (await signIn(app, "owner@example.test")).headers;
  other = (await signIn(app, "other@example.test")).headers;
  trainingOnly = (await signIn(app, "trainingonly@example.test")).headers;
});
after(() => fixture?.close());

const send = (method, url, headers, payload) => app.inject({ method, url, headers, payload });
async function ok(method, url, headers, payload, status = 200) {
  const response = await send(method, url, headers, payload);
  assert.equal(response.statusCode, status, response.body);
  return response.json();
}

test("Gym headcounts use current owner zone, allowed studio, paired provider sample and safe retries", async () => {
  const now = Math.floor(Date.now() / 1000);
  const { rows: [studio] } = await fixture.pool.query(`
    INSERT INTO integrations.connections (provider,retry_at) VALUES ('mysports',to_timestamp(0)) ON CONFLICT DO NOTHING;
    INSERT INTO occupancy.studios (connection_id,tenant,external_id,name,time_zone,enabled,shared,next_run)
    VALUES ('mysports','fixture','one','Fixture studio','UTC',true,true,now()+interval '1 day')
    RETURNING id::float8 AS id
  `).then(result => Array.isArray(result) ? result.at(-1) : result);
  await fixture.pool.query(`
    INSERT INTO occupancy.observations (studio_id,poll_slot,sampled_at,hour_start,hour_end,percentage)
    VALUES ($1,to_timestamp($2),to_timestamp($2),date_trunc('hour',to_timestamp($2)),date_trunc('hour',to_timestamp($2))+interval '1 hour',64)
  `, [studio.id, now - 60]);
  const zone = await ok("POST", "/places/zones", owner, {
    name: "Fixture zone", category: "Home", lat: 42, lon: 12, radius: 150,
    color: "#123456", icon: "home", notes: "", enabled: true, sync: false, commute: false,
  }, 201);
  const { configuration } = await ok("POST", "/places/devices", owner, {
    name: "Fixture tracker", tracker: "TS", timezone: "UTC",
  }, 201);
  const request = { requestId: randomUUID(), studioId: studio.id, zoneId: zone.id, people: 8 };
  assert.equal((await send("POST", "/training/occupancy/headcounts", owner, request)).statusCode, 409);
  assert.equal((await send("POST", "/training/occupancy/headcounts", trainingOnly, request)).statusCode, 403);
  const credentials = "Basic " + Buffer.from(configuration.username + ":" + configuration.password).toString("base64");
  const report = async (stamp, lat) => {
    const response = await send("POST", "/integrations/owntracks", { host, "x-forwarded-proto": "https", authorization: credentials },
      { _type: "location", tst: stamp, lat, lon: 12, acc: 3 });
    assert.equal(response.statusCode, 200, response.body);
  };
  await report(now - 20 * 60, 42);
  await report(now - 5 * 60, 42);
  const context = await ok("GET", "/places/home-context", owner);
  assert.equal(context.currentZoneId, zone.id);
  assert.deepEqual(context.zones, [{ id: zone.id, name: zone.name }]);
  assert.equal((await ok("GET", "/places/home-context", other)).currentZoneId, null);
  const saved = await ok("POST", "/training/occupancy/headcounts", owner, request, 201);
  assert.equal(saved.people, 8);
  assert.equal(saved.reportedPercentage, 64);
  assert.equal(saved.displayCapacity, 25);
  assert.ok(saved.reportedSampledAt);
  assert.deepEqual(await ok("POST", "/training/occupancy/headcounts", owner, request), saved);
  assert.equal((await send("POST", "/training/occupancy/headcounts", owner, { ...request, people: 9 })).statusCode, 409);
  assert.equal((await send("POST", "/training/occupancy/headcounts", other, { ...request, requestId: randomUUID() })).statusCode, 409);
  assert.equal((await ok("GET", "/training/occupancy/headcounts", other)).items.length, 0);
  assert.equal((await ok("GET", "/training/occupancy/headcounts", owner)).items.length, 1);
  await ok("POST", "/training/occupancy/headcounts", owner, { ...request, requestId: randomUUID(), people: 9 }, 201);
  assert.equal((await ok("GET", "/training/occupancy/headcounts?limit=1", owner)).nextOffset, 1);
  await report(now - 1, 43);
  assert.equal((await ok("GET", "/places/home-context", owner)).currentZoneId, null);
  assert.equal((await send("POST", "/training/occupancy/headcounts", owner, { ...request, requestId: randomUUID() })).statusCode, 409);
});
