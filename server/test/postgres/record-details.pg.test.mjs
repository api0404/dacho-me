import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";

// Small details that are set through the app: notes, categories, order and goal starts.
let fixture, app, owner, other;
before(async () => {
  fixture = await disposablePostgres();
  app = await fixture.startApp();
  for (const id of ["owner", "other"]) await seedAccount(fixture.pool, id, { files: true, weight: true, places: true });
  await fixture.pool.query(`UPDATE identity."user" SET calendar_timezone='UTC'`);
  owner = (await signIn(app, "owner@example.test")).headers;
  other = (await signIn(app, "other@example.test")).headers;
});
after(() => fixture?.close());
const send = (method, url, headers, payload) => app.inject({ method, url, headers, payload });
async function ok(method, url, payload, status = 200) {
  const response = await send(method, url, owner, payload);
  assert.equal(response.statusCode, status, response.body);
  return response.json();
}

test("a weight keeps its note until the note is changed", async () => {
  const booking = randomUUID(), input = { kg: 80, day: "2026-01-03", notes: " After a run " };
  const created = await ok("POST", "/weight/measurements", { ...input, booking });
  assert.equal(created.notes, "After a run");
  assert.equal((await ok("POST", "/weight/measurements", { ...input, booking })).id, created.id, "a retry is not a second entry");
  const edit = body => ok("PATCH", "/weight/measurements/" + created.id, { day: input.day, ...body });
  // Earlier clients send no note.
  const corrected = await edit({ kg: 79.5, revision: created.revision });
  assert.equal(corrected.notes, "After a run");
  assert.equal((await edit({ kg: 79.5, notes: "", revision: corrected.revision })).notes, "");
  assert.equal((await ok("GET", "/weight/measurements")).measurements[0].notes, "");
});

test("entries for today get the current time unless another one is given", async () => {
  await seedAccount(fixture.pool, "clock", { weight: true });
  await fixture.pool.query(`UPDATE identity."user" SET calendar_timezone='Pacific/Auckland' WHERE id='clock'`);
  const { headers } = await signIn(app, "clock@example.test");
  const call = async (method, path, body) => {
    const response = await send(method, path, headers, body);
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Pacific/Auckland", dateStyle: "short", timeStyle: "short" });
  const add = (path, body) => call("POST", path, { booking: randomUUID(), ...body });
  for (const [path, values] of [["/weight/measurements", { kg: 81 }], ["/weight/body/readings", { values: { "Waist (cm)": 80 } }]]) {
    const before = Date.now(), [day] = clock.format(before).split(" "), booking = randomUUID();
    const created = await add(path, { ...values, day, time: "", booking });
    const stamp = created.stamp ?? created.measuredAt;
    assert.ok(Date.parse(stamp) >= before && Date.parse(stamp) <= Date.now(), stamp);
    assert.equal([created.day, created.time].join(" "), clock.format(Date.parse(stamp)), "the time is local to the account");
    assert.equal((await add(path, { ...values, day, time: "", booking })).id, created.id, "a retry is not a second entry");
    assert.equal((await add(path, { ...values, day, time: "00:00" })).time, "00:00");
    assert.equal((await add(path, { ...values, day: "2026-01-04" })).time, "", "a past day has no known time");
    const cleared = await call("PATCH", `${path}/${created.id}`, { ...values, day, time: "", revision: created.revision });
    assert.equal(cleared.time, "", "a removed time stays removed");
  }
});

test("existing entries get their creation time only on the day they describe", async () => {
  const add = (id, day, recorded, source = "Manuell") => fixture.pool.query(`INSERT INTO body.weight_entries
    (user_id,id,day,recorded_at,updated_at,kg,source,revision,timezone) VALUES ('other',$1,$2,$3,$3,70,$4,'r','Europe/Vienna')`, [id, day, recorded, source]);
  await add("same", "2026-01-06", "2026-01-05T23:30:00Z");
  await add("later", "2026-01-05", "2026-01-05T23:30:00Z");
  await add("import", "2026-01-06", "2026-01-06T08:00:00Z", "Import");
  await fixture.pool.query(await readFile(new URL("../../migrations/0050-body-entry-times.sql", import.meta.url), "utf8"));
  const { rows } = await fixture.pool.query("SELECT id,measured_at,revision<>'r' changed FROM body.weight_entries WHERE user_id='other' ORDER BY id");
  assert.deepEqual(rows.map(row => [row.id, row.measured_at?.toISOString() ?? null, row.changed]),
    [["import", null, false], ["later", null, false], ["same", "2026-01-05T23:30:00.000Z", true]]);
});

test("own place categories are renamed and deleted together with their zones", async () => {
  await ok("POST", "/places/categories", { name: "Climbing" });
  const zone = await ok("POST", "/places/zones", { name: "Example hall", category: "Climbing", lat: 42, lon: 12, radius: 100,
    color: "#769bc9", icon: "pin", notes: "", enabled: true, sync: false, commute: false }, 201);
  const category = async () => (await ok("GET", "/places/config")).zones.find(item => item.id === zone.id).category;
  assert.equal((await send("PUT", "/places/categories/Climbing", owner, { name: "home" })).statusCode, 409);
  assert.equal((await send("PUT", "/places/categories/Home", owner, { name: "House" })).statusCode, 409);
  assert.equal((await send("PUT", "/places/categories/Climbing", other, { name: "Mine" })).statusCode, 404);
  await ok("PUT", "/places/categories/Climbing", { name: "Bouldering & more" });
  assert.equal(await category(), "Bouldering & more");
  assert.deepEqual((await ok("GET", "/places/config")).ownCategories, ["Bouldering & more"]);
  const { categories } = await ok("DELETE", "/places/categories/" + encodeURIComponent("Bouldering & more"));
  assert.equal(categories.includes("Bouldering & more"), false);
  assert.equal(await category(), "Other");
});

test("files in a collection are reordered", async () => {
  for (const id of ["one", "two", "three"]) await fixture.pool.query(`
    INSERT INTO library.files (id,user_id,stored_name,original_name,mime,size,created_at,visibility,final_hash)
    VALUES ($1,'owner',$1,$1,'text/plain',1,now(),'private','fixture-hash')`, [id]);
  const { bundle } = await ok("POST", "/bundles", { name: "Order", fileIds: ["one", "two", "three"] }, 201);
  const order = result => result.bundle.files.map(file => file.id);
  assert.deepEqual(order({ bundle }), ["one", "two", "three"]);
  assert.deepEqual(order(await ok("PATCH", "/bundles/" + bundle.id, { fileIds: ["three", "one", "two"] })), ["three", "one", "two"]);
  assert.deepEqual(order(await ok("PATCH", "/bundles/" + bundle.id, { fileIds: ["two", "unknown"] })), ["two", "three", "one"], "files not listed follow in their order");
  assert.deepEqual(order(await ok("PATCH", "/bundles/" + bundle.id, { name: "Renamed" })), ["two", "three", "one"]);
  assert.equal((await send("PATCH", "/bundles/" + bundle.id, other, { fileIds: ["one"] })).statusCode, 404);
});

test("a goal start can be entered, kept and taken from records again", async () => {
  const goal = { name: "Synthetic weight", type: "body_weight", target: 75, deadline: "2099-01-01" };
  const baseline = { value: 84, day: "2026-01-01", label: "84 kg" };
  const created = await ok("POST", "/goals", { ...goal, baseline, booking: randomUUID() });
  assert.deepEqual(created.baseline, baseline);
  const save = body => ok("PUT", "/goals/" + created.id, { ...goal, ...body });
  assert.deepEqual((await save({ target: 76 })).baseline, baseline, "an edit without a start keeps it");
  assert.equal((await send("PUT", "/goals/" + created.id, owner, { ...goal, baseline: { ...baseline, day: "2099-01-01" } })).statusCode, 422);
  for (const daysAgo of [0, 1, 2]) await ok("POST", "/weight/measurements",
    { kg: 82, day: new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10), booking: randomUUID() });
  assert.equal((await save({ baseline: null })).baseline.value, 82);
  const { items } = await ok("GET", "/goals/" + created.id + "/history");
  assert.deepEqual(items.map(item => item.definition.target), [76, 75]);
  assert.equal((await send("GET", "/goals/" + created.id + "/history", other)).json().items.length, 0);
});
