import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = await mkdtemp(join(tmpdir(), "dacho-places-"));
process.env.UPLOAD_DIR = join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "places-test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
const { buildApp } = await import(build + "/src/app.js");
const { setModules } = await import(build + "/src/domains/identity/modules.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { readPlaces } = await import(build + "/src/domains/places/analytics.js");
const { dateRange, minute } = await import(build + "/src/domains/places/model.js");
const { scopeEnabled } = await import(build + "/src/domains/integrations/oauth.js");
const app = await buildApp();
const host = { host: "app.dacho.me", origin: "https://app.dacho.me" };
const cookies = {};
const call = (method, url, owner, payload, headers = {}) => app.inject({ method, url, payload, headers: { ...host, ...(owner ? { cookie: cookies[owner] } : {}), ...headers } });
const basic = ({ username, password }) => "Basic " + Buffer.from(username + ":" + password).toString("base64");
const report = (config, payload, headers = {}) => call("POST", "/integrations/owntracks", null, payload, {
  authorization: basic(config), "x-forwarded-proto": "https", ...headers,
});
const stamp = Date.parse("2026-03-29T10:00:00Z");
const location = (minutes, lat = 48.11111, lon = 14.22222, extras = {}) => ({ _type: "location", tst: (stamp + minutes * minute) / 1000, lat, lon, acc: 12, ...extras });
const range = "?from=2026-03-29&to=2026-03-29";
const siteZone = { name: "Synthetic gym", category: "Training", lat: 48.11111, lon: 14.22222, radius: 150,
  color: "#769bc9", icon: "training", notes: "", enabled: true, sync: true, commute: false };

test("OwnTracks setup, isolation, offline backfill, visit recalculation and deletion", async t => {
  t.after(async () => { await app.close(); db.close(); await rm(root,{ recursive: true, force: true }); });
  const health = await call("GET","/health",null);
  assert.equal(health.statusCode,200);
  assert.deepEqual(health.json(),{ok:true});
  assert.match(health.headers["cache-control"],/no-store/);
  const password = "Synthetic account passphrase";
  const hash = await hashPassword(password);
  for (const id of ["alice", "bob", "nogrant"]) {
    const now = Date.now();
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,1,?,?,'user')").run(id,id,id+"@example.test",now,now);
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,?,?)").run(id,id,id,hash,now,now);
    setModules(id,{ places: id !== "nogrant" });
    const signIn = await call("POST","/auth/sign-in/email",null,{ email:id+"@example.test", password });
    assert.equal(signIn.statusCode,200,signIn.body);
    cookies[id] = signIn.cookies.map(cookie => cookie.name + "=" + cookie.value).join("; ");
  }
  assert.equal((await call("GET","/places/config","nogrant")).statusCode,403);
  assert.equal((await call("GET","/places/config",null)).statusCode,401);
  assert.equal(scopeEnabled("alice","places:summary"),true);
  assert.equal(scopeEnabled("nogrant","places:summary"),false);
  assert.equal((await call("GET","/places/config","alice",undefined,{host:"dacho.me"})).statusCode,404);
  // Built-in Social is available to existing users without duplicating an existing custom category.
  db.prepare("INSERT INTO places_categories (user_id,name) VALUES (?,?)").run("alice","Social");
  for (const owner of ["alice", "bob"]) {
    const categories = (await call("GET","/places/config",owner)).json().categories;
    assert.equal(categories.filter(name => name === "Social").length,1);
  }
  assert.equal((await call("POST","/places/categories","alice",{ name:"Social" })).statusCode,409);
  const social = await call("POST","/places/zones","bob",{...siteZone,name:"Synthetic social place",category:"Social",icon:"social",color:"#c17ba5",sync:false});
  assert.equal(social.statusCode,201,social.body);
  assert.equal(social.json().category,"Social");
  assert.equal(social.json().icon,"social");
  assert.equal((await call("DELETE",`/places/zones/${social.json().id}`,"bob")).statusCode,204);
  assert.equal((await call("GET","/places/config","alice")).json().settings.streetMap,true);
  db.prepare("UPDATE user SET createdAt=(SELECT street_map_since-1 FROM places_defaults WHERE id=1) WHERE id='bob'").run();
  assert.equal((await call("GET","/places/config","bob")).json().settings.streetMap,false);
  assert.equal((await call("PUT","/places/settings","alice",{ timezone:"Europe/Vienna",retentionDays:null,streetMap:false })).json().streetMap,false);
  const tile = { z: 2, x: 1, y: 1 };
  const referer = { referer: "https://app.dacho.me/places" };
  assert.equal((await call("POST","/places/map-tiles","alice",tile,referer)).statusCode,403);
  const preference = await call("PUT","/places/settings","alice",{ timezone:"Europe/Vienna",retentionDays:null,streetMap:true });
  assert.equal(preference.json().streetMap,true);
  assert.deepEqual(preference.json().reconstruction,{bridgeMinutes:1440,ongoingMinutes:360,geofenceHours:24});
  const reconstruction={bridgeMinutes:120,ongoingMinutes:45,geofenceHours:12};
  assert.equal((await call("PUT","/places/settings","alice",{timezone:"Europe/Vienna",retentionDays:null,reconstruction:{...reconstruction,bridgeMinutes:1441}})).statusCode,400);
  assert.deepEqual((await call("PUT","/places/settings","alice",{timezone:"Europe/Vienna",retentionDays:null,reconstruction})).json().reconstruction,reconstruction);
  assert.deepEqual((await call("PUT","/places/settings","alice",{timezone:"Europe/Vienna",retentionDays:null})).json().reconstruction,reconstruction);
  assert.deepEqual((await call("GET","/places/config","bob")).json().settings.reconstruction,{bridgeMinutes:1440,ongoingMinutes:360,geofenceHours:24});
  assert.equal((await call("POST","/places/map-tiles","bob",tile,referer)).statusCode,403);
  assert.equal((await call("POST","/places/map-tiles","alice",{ ...tile, x: 4 },referer)).statusCode,400);
  const originalFetch = globalThis.fetch;
  let tileFetches = 0;
  try {
    globalThis.fetch = async (url, options) => {
      if (!String(url).startsWith("https://tile.openstreetmap.org/")) return originalFetch(url, options);
      tileFetches++;
      assert.equal(url,"https://tile.openstreetmap.org/2/1/1.png");
      assert.deepEqual([...options.headers.keys()],["accept","referer","user-agent"]);
      assert.equal(options.headers.get("referer"),referer.referer);
      assert.match(options.headers.get("user-agent"),/^dacho.me Places/);
      return new Response(Buffer.from([137,80,78,71,13,10,26,10]),{ headers:{ "Content-Type":"image/png","Cache-Control":"max-age=300" } });
    };
    for (let i=0;i<170;i++) {
      const response = await call("POST","/places/map-tiles","alice",tile,referer);
      assert.equal(response.statusCode,200,response.body);
      assert.match(response.headers["cache-control"],/no-store/);
      assert.ok(Number(response.headers["x-places-tile-ttl"]) > 0);
    }
    assert.equal(tileFetches,1, "Cached tiles are not restricted by the previous 160-request limit");
    globalThis.fetch = async (url, options) => {
      if (!String(url).startsWith("https://tile.openstreetmap.org/")) return originalFetch(url, options);
      tileFetches++;
      return new Response(null,{status:429,headers:{"Retry-After":"30"}});
    };
    const limited = await call("POST","/places/map-tiles","alice",{...tile,x:2},referer);
    assert.equal(limited.statusCode,429);
    assert.ok(Number(limited.headers["retry-after"]) >= 29);
    const duringCooldown = await call("POST","/places/map-tiles","alice",{...tile,x:3},referer);
    assert.equal(duringCooldown.statusCode,429);
    assert.equal(tileFetches,2,"Upstream cooldown prevents more downloads");
    assert.equal((await call("POST","/places/map-tiles","alice",tile,referer)).statusCode,200,"Cache remains available during upstream cooldown");
  } finally { globalThis.fetch = originalFetch; }
  const created = await call("POST","/places/devices","alice",{ name: "Synthetic iPhone", tracker: "ip", timezone: "Europe/Vienna" });
  assert.equal(created.statusCode,201,created.body);
  assert.match(created.headers["cache-control"],/no-store/);
  const { configuration, device } = created.json();
  assert.equal(configuration.monitoring,1);
  assert.equal(configuration.mode,3);
  assert.equal(configuration.url,"https://app.dacho.me/api/integrations/owntracks");
  assert.equal(configuration.allowinvalidcerts,false);
  assert.equal(configuration.tid,"IP");
  assert.equal(configuration.password.length,43);
  assert.notEqual(db.prepare("SELECT credential_hash FROM places_devices WHERE id=?").get(device.id).credential_hash,configuration.password);
  assert.equal((await call("POST",`/places/devices/${device.id}/rotate`,"bob")).statusCode,404);
  assert.equal((await report(configuration,location(5),{"x-forwarded-proto":"http"})).statusCode,403);
  assert.equal((await report({...configuration,password:"x".repeat(43)},location(5))).statusCode,401);
  assert.equal((await report(configuration,location(5,91))).statusCode,400);
  assert.equal((await call("POST", "/places/geocode", null, { query: "School" })).statusCode, 401);
  assert.equal((await call("POST", "/places/geocode", "nogrant", { query: "School" })).statusCode, 403);
  assert.equal((await call("POST", "/places/geocode", "alice", { query: "ab" })).statusCode, 400);
  assert.equal((await call("POST", "/places/geocode", "alice", { query: "School", lat: 89 })).statusCode, 400);
  const realFetch = globalThis.fetch;
  let providerCalls = 0;
  try {
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (url.hostname !== "photon.komoot.io") return realFetch(input, options);
      providerCalls++;
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        q: "Example School", limit: "6", lat: "47.6", lon: "14.1", zoom: "7", location_bias_scale: "0.8",
      });
      return Response.json({ features: [{ geometry: { type: "Point", coordinates: [14.22222, 48.11111] },
        properties: { name: "Example School", city: "Example", country: "Austria" } }] });
    };
    for (const owner of ["alice", "alice", "bob"]) {
      const results = await call("POST", "/places/geocode", owner, { query: "Example School" });
      assert.equal(results.statusCode, 200);
      assert.deepEqual(results.json().items, [{ name: "Example School", address: "Example, Austria", lat: 48.11111, lon: 14.22222 }]);
    }
    assert.equal(providerCalls, 2);
  } finally { globalThis.fetch = realFetch; }
  const zone = (await call("POST","/places/zones","alice",{...siteZone,address:"Example, Austria"})).json();
  assert.equal(zone.address,"Example, Austria");
  assert.equal((await call("PUT",`/places/zones/${zone.id}`,"alice",siteZone)).json().address,"Example, Austria");
  assert.equal((await call("PUT",`/places/zones/${zone.id}`,"bob",siteZone)).statusCode,404);
  assert.deepEqual((await report(configuration,location(12,48.11111,14.22222,{ batt: 80 }))).json(),[]);
  assert.equal((await call("PUT",`/places/devices/${device.id}/sync`,"alice",{ enabled:true, queue:true })).statusCode,200);
  const older = location(1,48.11111,14.22222,{ motionactivities:["stationary"], user:"bob", topic:"owntracks/bob/spoofed", batt:0 });
  const commands = (await report(configuration,older)).json();
  assert.equal(commands[0].action,"setWaypoints");
  assert.equal(commands[0].waypoints.waypoints[0].tst,zone.waypoint_stamp);
  await report(configuration,older);
  await report(configuration,location(17,48.113,14.22222,{ acc:250 }));
  assert.equal((await call("GET","/places/devices","alice")).json().devices[0].lastLocation.stamp,stamp+17*minute);
  assert.equal((await call("GET","/places/devices","alice")).json().devices[0].battery.battery,80);
  const inferred = readPlaces("alice",{from:"2026-03-29",to:"2026-03-29"});
  assert.equal(inferred.sampleCount,3);
  assert.equal(inferred.visits[0].method,"inferred");
  assert.equal(inferred.totals.known,11*minute);
  const ranking = async (owner = "alice") => {
    const result = await call("GET","/places/zones/durations",owner);
    assert.equal(result.statusCode,200,result.body);
    assert.match(result.headers["cache-control"],/no-store/);
    return result.json().durations;
  };
  assert.deepEqual(await ranking(),{[zone.id]:11*minute});
  assert.deepEqual(await ranking(),{[zone.id]:11*minute});
  assert.deepEqual(await ranking("bob"),{});
  assert.equal((await call("GET","/places/zones/durations","nogrant")).statusCode,403);
  assert.equal(inferred.calendarEnd-inferred.start,23*60*minute);
  assert.equal(dateRange("Europe/Vienna","2026-10-25").end-dateRange("Europe/Vienna","2026-10-25").start,25*60*minute);
  const event = (event, minutes) => ({ _type:"transition", tst:(stamp+minutes*minute)/1000, wtst:zone.waypoint_stamp, desc:zone.waypoint_name, event, t:"c" });
  await report(configuration,event("leave",40));
  await report(configuration,event("enter",0));
  const history = (await call("GET","/places/history"+range,"alice")).json();
  assert.equal(history.totals.known,40*minute);
  assert.equal((await call("GET","/places/history"+range,"bob")).json().totals.known,0);
  assert.equal((await call("GET","/places/timeline"+range,"alice")).json().items.find(item=>item.type==="visit").method,"confirmed");
  const exported = await call("GET","/places/export","alice");
  assert.equal(exported.statusCode,200,exported.body);
  assert.equal(exported.json().events.length,5);
  assert.ok(exported.json().events.some(row=>row.motion==='["stationary"]'));
  assert.ok(!(await call("GET","/places/export?format=csv","alice")).body.includes(configuration.password));
  assert.equal((await call("DELETE",`/places/zones/${zone.id}`,"alice")).statusCode,204);
  assert.equal((await call("GET","/places/history"+range,"alice")).json().totals.known,0);
  assert.deepEqual(await ranking(),{}, "Deleting a zone invalidates the cached ranking");
  assert.equal((await call("DELETE","/places/history","alice",{ all:false,from:"2026-03-29",to:"2026-03-29" })).json().deleted,5);
  assert.deepEqual(await ranking(),{});
  await report(configuration,older);
  assert.equal((await call("GET","/places/export","alice")).json().events.length,0);
  const freshZone = await call("POST","/places/zones","alice",{...siteZone,name:"Auto sync test"});
  assert.equal(freshZone.statusCode,201,freshZone.body);
  const fresh = freshZone.json();
  const status = async () => (await call("GET","/places/devices","alice")).json().devices[0];
  assert.ok((await status()).syncRequested);
  const auto = (await report(configuration,location(18))).json();
  assert.equal(auto[0].action,"setWaypoints");
  assert.equal(auto[0].waypoints.waypoints.length,1);
  assert.equal(auto[0].waypoints.waypoints[0].tst,fresh.waypoint_stamp);
  assert.equal((await status()).syncRequested,null);
  assert.equal((await status()).syncVerified,null);
  assert.equal((await call("PUT",`/places/zones/${fresh.id}`,"alice",{...siteZone,name:"Auto sync test",color:"#c17ba5"})).statusCode,200);
  assert.equal((await status()).syncRequested,null,"Appearance changes must not queue a sync");
  assert.equal((await call("PUT",`/places/zones/${fresh.id}`,"alice",{...siteZone,name:"Auto sync test",radius:200})).statusCode,200);
  assert.ok((await status()).syncRequested);
  const updated = (await report(configuration,location(19))).json();
  assert.equal(updated[0].waypoints.waypoints[0].rad,200);
  assert.equal((await call("DELETE",`/places/zones/${fresh.id}`,"alice")).statusCode,204);
  assert.ok((await status()).syncRemovals > 0);
  assert.equal((await status()).syncRequested,null);
  assert.deepEqual((await report(configuration,location(20))).json(),[],"Removal requires explicit confirmation");
  assert.equal((await call("PUT",`/places/devices/${device.id}/sync`,"alice",{enabled:true,queue:true,remove:true})).statusCode,200);
  const removals = (await report(configuration,location(21))).json();
  assert.ok(removals[0].waypoints.waypoints.some(item=>item.tst===fresh.waypoint_stamp && item.lat===-1_000_000));
  assert.equal((await call("DELETE",`/places/devices/${device.id}`,"alice")).statusCode,204);
  assert.equal((await report(configuration,location(10))).statusCode,401);

  // Independent authenticated sources can be linked retroactively without changing raw events.
  const primary = (await call("POST","/places/devices","bob",{name:"Phone",tracker:"PH"})).json();
  const secondary = (await call("POST","/places/devices","bob",{name:"Shortcut",tracker:"SC"})).json();
  const target = (await call("POST","/places/zones","bob",{...siteZone,sync:false})).json();
  const sourceUrl = `/places/devices/${secondary.device.id}/source`;
  assert.equal((await call("PUT",sourceUrl,"alice",{sourceKind:"shortcut",linkedDeviceId:primary.device.id})).statusCode,404);
  assert.equal((await report(primary.configuration,location(0))).statusCode,200);
  assert.equal((await report(primary.configuration,location(5))).statusCode,200);
  const weak = location(65); delete weak.acc;
  assert.equal((await report(secondary.configuration,weak)).statusCode,200);
  const date = {from:"2026-03-29",to:"2026-03-29"};
  assert.equal(readPlaces("bob",date,stamp+66*minute).current.end,stamp+5*minute);
  const linked = await call("PUT",sourceUrl,"bob",{sourceKind:"shortcut",linkedDeviceId:primary.device.id});
  assert.equal(linked.statusCode,200,linked.body);
  assert.equal(linked.json().linkedDeviceId,primary.device.id);
  assert.equal((await call("PUT",`/places/devices/${secondary.device.id}/sync`,"bob",{enabled:true,queue:true})).statusCode,400);
  const merged = readPlaces("bob",date,stamp+66*minute);
  assert.equal(merged.current.end,stamp+65*minute);
  assert.equal(merged.visits.length,1);
  assert.equal(merged.totals.known,65*minute);
  assert.equal(merged.reconstructedDuration,60*minute);
  assert.equal(merged.mobility.observedMeters,0);
  assert.equal(readPlaces("bob",{...date,device:secondary.device.id},stamp+66*minute).totals.known,0);
  const raw = (await call("GET","/places/export","bob")).json().events;
  assert.equal(raw.find(row=>row.device_id===secondary.device.id).accuracy,null);
  assert.equal(merged.visits[0].zoneId,target.id);
  assert.deepEqual(await ranking("bob"),{[target.id]:65*minute}, "Ranking combines linked location sources");
  // A reliable departure prevents a later weak fix from creating a new stay.
  assert.equal((await report(primary.configuration,location(70,49,15))).statusCode,200);
  const late = location(80); delete late.acc;
  assert.equal((await report(secondary.configuration,late)).statusCode,200);
  const departed = readPlaces("bob",date,stamp+81*minute);
  assert.equal(departed.current,null);
  assert.equal(departed.totals.known,65*minute);
  assert.equal((await call("DELETE","/places/history","bob",{all:false,from:"2026-03-29",to:"2026-03-29"})).statusCode,200);
  assert.deepEqual(await ranking("bob"),{}, "History deletion invalidates cached durations immediately");
});
