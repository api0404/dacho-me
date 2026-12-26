import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, sdkClient } from "./oauth.mjs";

const user = "inventory-owner", foreign = "inventory-other";
let fixture, pool, app, headers;
before(async () => {
  fixture = await disposablePostgres();
  ({ pool } = fixture);
  app = await fixture.startApp();
  const modules = { files: true, nutrition: true, weight: true, boostcamp: true, places: true };
  headers = (await signIn(app, await seedAccount(pool, user, modules))).headers;
  await seedAccount(pool, foreign, modules);
  for (const [id, day] of [[user, "2026-01-05"], [user, "2026-03-20"], [foreign, "2020-01-01"]]) {
    await pool.query("INSERT INTO nutrition.days(user_id,day,completeness) VALUES($1,$2,'Vollständig')", [id, day]);
    await pool.query("INSERT INTO nutrition.entries(user_id,id,day,name,kcal,protein,carbs,fat,revision) VALUES($1,$2,$3,'Fixture',500,20,50,10,$2)", [id, randomUUID(), day]);
  }
  await pool.query("INSERT INTO training.exercise_variants(user_id,series,name,aliases,mode) VALUES($1,'bench','Bench press',ARRAY['Bench press'],'barbell')", [user]);
  // 23:30 UTC belongs to the following day in Vienna.
  await pool.query("INSERT INTO training.sessions(user_id,id,started_at,title) VALUES($1,'workout:one','2026-02-01T23:30:00Z','Workout')", [user]);
  await pool.query("INSERT INTO training.sets(user_id,id,source_page_id,session_id,series,load,reps,set_type) VALUES($1,'set:1','set:1','workout:one','bench',60,5,'working'),($1,'set:2','set:2','workout:one','bench',60,5,'working')", [user]);
  await pool.query("INSERT INTO places.devices(id,user_id,name,credential_hash,tracker,created_at) VALUES('inventory-phone',$1,'Phone','fixture','PH',now())", [user]);
  await pool.query("INSERT INTO places.events(user_id,device_id,fingerprint,kind,stamp,received,lat,lon) VALUES($1,'inventory-phone','a','location','2026-02-01T10:00:00Z',now(),48,14),($1,'inventory-phone','b','transition','2026-02-03T10:00:00Z',now(),48,14)", [user]);
  await pool.query("INSERT INTO library.files(id,user_id,stored_name,original_name,mime,size,created_at,visibility,expires_at) VALUES('kept',$1,'kept','kept.txt','text/plain',7,'2026-02-01T10:00:00Z','private',NULL),('expired',$1,'expired','expired.txt','text/plain',9,'2026-02-01T10:00:00Z','private',now()-interval '1 day')", [user]);
  await pool.query("INSERT INTO integrations.connections(user_id,provider,credential_secret,summary) VALUES($1,'boostcamp','fixture',$2)", [user, { workouts: 1, attention: false, programAudit: { state: "discovery_only", sources: [] } }]);
});
after(() => fixture?.close());

async function connect(t, scope) {
  const { access_token } = await oauth(app).connect(headers, scope);
  const client = await sdkClient(app, access_token);
  t.after(() => client.close());
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    return result.structuredContent;
  };
}

test("inventory counts every source for one account in local days", async () => {
  const { dataInventory } = await import("../../dist/src/domains/integrations/inventory-tools.js");
  const { timezone, items } = await dataInventory(user, () => true);
  assert.equal(timezone, "Europe/Vienna");
  assert.equal(items.length, 12);
  const get = source => items.find(item => item.source === source);
  assert.deepEqual(get("nutrition_entries"), { source: "nutrition_entries", unit: "logged foods", count: 2, days: 2, firstDay: "2026-01-05", lastDay: "2026-03-20", details: { distinctFoods: 0 } });
  assert.equal(get("training_sessions").firstDay, "2026-02-02");
  assert.deepEqual(get("training_sessions").details, { sets: 2 });
  assert.equal(get("places").count, 1);
  assert.equal(get("files").count, 1);
  assert.deepEqual(get("files").details, { bytes: 7 });
  const { unit: _unit, ...journal } = get("journal");
  assert.deepEqual(journal, { source: "journal", count: 0, days: 0, firstDay: null, lastDay: null });
});

test("inventory returns only granted sources", async t => {
  const call = await connect(t, "nutrition:read training:read");
  assert.deepEqual((await call("get_data_inventory")).items.map(item => item.source), ["nutrition_entries", "training_sessions"]);
});

test("long nutrition ranges omit untracked days unless requested", async t => {
  const call = await connect(t, "nutrition:read");
  const range = { start: "2026-01-01", end: "2026-03-31" };
  const compact = await call("get_nutrition", range);
  assert.deepEqual(compact.days.map(day => day.day), ["2026-03-20", "2026-01-05"]);
  assert.equal(compact.untrackedDaysOmitted, true);
  assert.equal(compact.counts.untracked, 88);
  const full = await call("get_nutrition", { ...range, includeUntrackedDays: true });
  assert.equal(full.days.length, 90);
  assert.equal(full.untrackedDaysOmitted, false);
  assert.deepEqual(full.averages, compact.averages);
  const month = await call("get_nutrition", { start: "2026-01-01", end: "2026-01-31" });
  assert.equal(month.days.length, 31);
  const empty = await call("get_nutrition", { start: "2026-01-02", end: "2026-01-02" });
  assert.equal(empty.days[0].status, "untracked");
});

test("tracker status omits the program audit but keeps the sync result", async t => {
  const call = await connect(t, "training:read");
  const { training } = await call("get_tracker_status");
  assert.equal(training.result.workouts, 1);
  assert.equal("programAudit" in training.result, false);
});

test("metric discovery states required filters and range limits", async t => {
  const call = await connect(t, "occupancy:read places:summary");
  const { items } = await call("describe_metrics");
  const metric = id => items.find(item => item.id === id);
  assert.deepEqual(metric("occupancy.mean_observed").requiredFilters, ["studioId"]);
  assert.equal(metric("occupancy.mean_observed").maxRangeDays, 31);
  assert.equal(metric("places.dwell_minutes").maxRangeDays, 90);
  assert.deepEqual(metric("places.dwell_minutes").requiredFilters, []);
});
