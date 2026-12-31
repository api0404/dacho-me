import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, seedAccount, signIn } from "./accounts.mjs";

let fixture, pool, app, headers, foreign, without;
const owner = "food-components-owner", other = "food-components-other";
const get = (id, as = headers) => app.inject({ url: `/nutrition/foods/${id}/components`, headers: as });
const read = async id => {
  const response = await get(id);
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
};
async function food({ user = owner, unit = "g", macros = [250, 10, 30, 8], link, parts = [] } = {}) {
  const id = randomUUID();
  await pool.query(`INSERT INTO nutrition.foods (user_id,id,name,unit,kcal,protein,carbs,fat,source,revision)
    VALUES ($1,$2,'Fixture dish',$3,$4,$5,$6,$7,'Etikett','r')`, [user, id, unit, ...macros]);
  if (link) await pool.query("INSERT INTO nutrition.food_mappings (user_id,food_id,unit,status,revision) VALUES ($1,$2,$3,$4,'r1')",
    [user, id, link.unit ?? "g", link.status]);
  for (const [code, grams] of parts)
    await pool.query("INSERT INTO nutrition.food_components (user_id,food_id,bls_code,grams) VALUES ($1,$2,$3,$4)", [user, id, code, grams]);
  return id;
}

before(async () => {
  fixture = await disposablePostgres();
  ({ pool } = fixture);
  app = await fixture.startApp();
  ({ headers } = await signIn(app, await seedAccount(pool, owner, { nutrition: true })));
  ({ headers: foreign } = await signIn(app, await seedAccount(pool, other, { nutrition: true })));
  ({ headers: without } = await signIn(app, await seedAccount(pool, "food-components-none", {})));
  const macros = (kcal, protein, carbs, fat) => JSON.stringify({ ENERCC: { value: kcal }, PROT625: { value: protein }, CHO: { value: carbs }, FAT: { value: fat },
    VITC: { value: fat === 1 ? 2 : 0, unit: "mg" }, VITK: { value: fat === 1 ? 5 : null, unit: "µg" }, FE: { value: 1, unit: "mg" }, "F20:5CN3": { value: null, unit: "g" } });
  for (const [code, name, ...values] of [["C100000", "Reis roh", 350, 7, 78, 1], ["Q100000", "Rapsöl", 900, 0, 0, 100]])
    await pool.query("INSERT INTO nutrition.bls_foods VALUES ($1,$2,$2,$2,'4.0',$3,$4,$5,$6,$7)", [code, name, ...values, macros(...values)]);
});
after(() => fixture?.close());

test("a food without a mapping is a normal answer, an unknown or foreign food is not", async () => {
  assert.deepEqual(await read(await food()), { mapping: null, macroWarnings: [], overrides: null });
  assert.equal((await get(randomUUID())).statusCode, 404);
  const mine = await food({ link: { status: "verified" }, parts: [["C100000", 100]] });
  assert.equal((await get(mine, foreign)).statusCode, 404);
  assert.equal((await get(mine, foreign)).json().mapping, undefined);
});

test("the endpoint needs a session and the nutrition module", async () => {
  const id = await food();
  assert.equal((await get(id, browser)).statusCode, 401);
  assert.equal((await get(id, without)).statusCode, 403);
});

test("components come largest first with their name, code and grams, without nutrient values", async () => {
  const id = await food({ macros: [350, 7, 78, 1], link: { status: "estimated" }, parts: [["Q100000", 0.5], ["C100000", 98]] });
  assert.deepEqual(await read(id), { mapping: { unit: "g", status: "estimated", revision: "r1", components: [
    { code: "C100000", grams: 98, name: "Reis roh" }, { code: "Q100000", grams: 0.5, name: "Rapsöl" }] }, macroWarnings: [], overrides: null });
});

test("a large difference to the food's own macros is reported per 100 g", async () => {
  const id = await food({ macros: [500, 7, 78, 1], link: { status: "estimated" }, parts: [["C100000", 100], ["Q100000", 10]] });
  assert.deepEqual((await read(id)).macroWarnings, [{ macro: "fat", food: 1, components: 11 }]);
});

test("a verified empty mapping, a dropped code and a changed unit stay readable", async () => {
  const empty = await read(await food({ macros: [0, 0, 0, 0], link: { status: "verified" } }));
  assert.deepEqual([empty.mapping.status, empty.mapping.components, empty.macroWarnings], ["verified", [], []]);
  const dropped = await read(await food({ link: { status: "verified" }, parts: [["X999999", 60], ["C100000", 40]] }));
  assert.deepEqual(dropped.mapping.components.map(({ code, name }) => [code, name]), [["X999999", null], ["C100000", "Reis roh"]]);
  assert.deepEqual(dropped.macroWarnings, [], "unknown components are not compared");
  const changed = await read(await food({ unit: "ml", link: { status: "verified", unit: "g" }, parts: [["Q100000", 100]] }));
  assert.deepEqual([changed.mapping.unit, changed.macroWarnings], ["g", []]);
});

test("own values stand next to what the components give and can be reset one by one", async () => {
  const id = await food({ link: { status: "verified" }, parts: [["C100000", 50], ["Q100000", 10]] });
  await pool.query("INSERT INTO nutrition.food_nutrient_sets (user_id,food_id,unit,revision) VALUES ($1,$2,'g','o1')", [owner, id]);
  for (const [code, value, source, status] of [["VITC", 80, "https://example.com/label", "verified"], ["VITK", 0, "Label", "estimated"], ["F20:5CN3", null, "Not stated", "estimated"]])
    await pool.query("INSERT INTO nutrition.food_nutrients VALUES ($1,$2,$3,$4,$5,$6)", [owner, id, code, value, source, status]);
  const { overrides, mapping } = await read(id);
  assert.equal(mapping.components.length, 2);
  assert.deepEqual(overrides, { unit: "g", revision: "o1", nutrients: [
    { code: "F20:5CN3", name: "EPA", unit: "g", value: null, source: "Not stated", status: "estimated", reference: null },
    { code: "VITC", name: "Vitamin C", unit: "mg", value: 80, source: "https://example.com/label", status: "verified", reference: { value: 1, complete: true } },
    { code: "VITK", name: "Vitamin K", unit: "µg", value: 0, source: "Label", status: "estimated", reference: { value: 2.5, complete: false } }] });
  const exported = await app.inject({ url: "/account/export/nutrition", headers });
  assert.equal(exported.statusCode, 200, exported.body);
  assert.deepEqual(exported.json().data.foods.find(item => item.id === id).nutrientOverrides.nutrients.map(item => [item.code, item.value, item.source]),
    [["F20:5CN3", null, "Not stated"], ["VITC", 80, "https://example.com/label"], ["VITK", 0, "Label"]]);
  const reset = (code, revision, as = headers) => app.inject({ method: "DELETE",
    url: `/nutrition/foods/${id}/nutrients/${encodeURIComponent(code)}?revision=${revision}`, headers: { ...browser, ...as } });
  assert.equal((await reset("VITC", "old")).statusCode, 409);
  assert.equal((await reset("VITC", "o1", foreign)).statusCode, 404);
  assert.equal((await reset("FE", "o1")).statusCode, 404);
  let current = overrides;
  for (const code of ["VITC", "F20:5CN3", "VITK"]) {
    const response = await reset(code, current.revision);
    assert.equal(response.statusCode, 200, response.body);
    const next = response.json();
    assert.ok(!next.overrides?.nutrients.some(item => item.code === code));
    assert.deepEqual(next.mapping, mapping, "the components stay");
    current = next.overrides;
  }
  assert.equal(current, null);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.food_nutrient_sets WHERE food_id=$1", [id])).rowCount, 0);
});
