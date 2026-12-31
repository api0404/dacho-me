import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

const day = "2026-01-05";
const nutrients = (kcal, protein, carbs, fat, iron, extra = {}) => ({
  ENERCC: { value: kcal, unit: "kcal", label: "ENERCC Energie [kcal/100g]" },
  PROT625: { value: protein, unit: "g", label: "PROT625 Protein [g/100g]" },
  CHO: { value: carbs, unit: "g", label: "CHO Kohlenhydrate [g/100g]" },
  FAT: { value: fat, unit: "g", label: "FAT Fett [g/100g]" },
  FE: { value: iron, unit: "mg", label: "FE Eisen [mg/100g]", ...(iron === null && { raw: "-" }) },
  VITC: { value: null, raw: "<LOD", unit: "mg", label: "VITC Vitamin C [mg/100g]" },
  FASAT: { value: 1, unit: "g", label: "FASAT Fettsäuren, gesättigt [g/100g]" }, ...extra,
});
const reference = [
  ["C100000", "Reis roh", "Rice raw", 350, 7, 78, 1, 2],
  ["M100000", "Milch", "Milk", 65, 3.4, 4.8, 3.5, 0],
  ["G100000", "Linsen gekocht", "Lentils cooked", 110, 9, 17, 0.5, 3],
  ["R100000", "Salz", "Salt", 0, 0, 0, 0, null],
];
let fixture, pool, owner, call, foreign, readOnly;

async function importReference(rows = reference) {
  // The same steps as import-bls.mjs: empty the table, then refill it.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM nutrition.bls_foods");
    for (const [code, name, english, kcal, protein, carbs, fat, iron] of rows)
      await client.query("INSERT INTO nutrition.bls_foods VALUES ($1,$2,$3,$4,'4.0 (2025)',$5,$6,$7,$8,$9)",
        [code, name, english, `${name} ${english} ${code}`.toLowerCase(), kcal, protein, carbs, fat,
          JSON.stringify(nutrients(kcal, protein, carbs, fat, iron))]);
    await client.query("COMMIT");
  } finally { client.release(); }
}
before(async () => {
  fixture = await disposablePostgres();
  ({ pool } = fixture);
  const app = await fixture.startApp();
  const connect = async (user, scope) => {
    const { headers } = await signIn(app, await seedAccount(pool, user, { nutrition: true }));
    const { access_token: token } = await oauth(app).connect(headers, scope);
    return async (name, args) => {
      const response = await rpc(app, token, "tools/call", { name, arguments: args });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().result ?? response.json();
    };
  };
  await importReference();
  const raw = await connect("nutrient-owner", "nutrition:read nutrition:write");
  owner = async (name, args) => {
    const result = await raw(name, args);
    assert.ok(!result.isError && result.structuredContent, JSON.stringify(result));
    return result.structuredContent;
  };
  call = raw;
  foreign = await connect("nutrient-other", "nutrition:read nutrition:write");
  readOnly = await connect("nutrient-reader", "nutrition:read");
});
after(() => fixture?.close());

const createFood = async (name, unit, [kcal, protein, carbs, fat]) => (await owner("save_nutrition_food", { change: { action: "create",
  requestId: randomUUID(), profile: { name, unit, source: "label", macros: { kcal, protein, carbs, fat } } } })).food;
const log = async (foodId, value, unit = "g", date = day) => {
  const { results: [result] } = await owner("log_nutrition", { day: date, items: [{ requestId: randomUUID(), foodId, quantity: { value, unit } }] });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.entry;
};
const set = async (...items) => (await owner("set_food_components", { items: items.map(item => ({ requestId: randomUUID(), unit: "g", status: "verified", ...item })) })).results;
const own = async (...items) => (await owner("set_food_nutrients", { items: items.map(item => ({ requestId: randomUUID(), unit: "g", ...item })) })).results;
const value = (code, amount, status = "verified", source = "Label") => ({ code, value: amount, status, source });
const read = async (args = {}) => {
  const result = await owner("get_nutrients", { start: day, end: day, ...args });
  return { ...result, by: Object.fromEntries(result.nutrients.map(item => [item.code, item])) };
};
const reset = () => pool.query("DELETE FROM nutrition.days WHERE user_id='nutrient-owner'");
const snapshot = async () => (await pool.query(`SELECT (SELECT jsonb_agg(e ORDER BY id) FROM nutrition.entries e) AS entries,
  (SELECT jsonb_agg(f ORDER BY id) FROM nutrition.foods f) AS foods`)).rows[0];

test("reference search takes several terms and keeps imported foods", async () => {
  const { importReference: importFood } = await import("../../dist/src/domains/nutrition/discovery.js");
  const food = await importFood("nutrient-owner", { provider: "bls", id: "C100000" });
  const found = await owner("search_reference_foods", { queries: ["rice raw", "Linsen", "M100000", "unknown food"] });
  assert.equal(found.available, true);
  assert.deepEqual(found.searches.map(({ items }) => items.map(item => [item.code, item.foodId])),
    [[["C100000", food.id]], [["G100000", null]], [["M100000", null]], []]);
  const { searchBls } = await import("../../dist/src/domains/nutrition/discovery.js");
  const web = await searchBls("nutrient-owner", "rice raw");
  assert.deepEqual(web.foods, [], "the web search still hides imported foods");
  assert.deepEqual(Object.keys((await searchBls("nutrient-owner", "Milch")).foods[0]).sort(),
    ["brand", "id", "macros", "name", "provider", "release", "sourceUrl", "unit"]);
  const other = (await foreign("search_reference_foods", { queries: ["rice"] })).structuredContent;
  assert.equal(other.searches[0].items[0].foodId, null, "imports of other accounts stay private");
});

test("dishes, density, null and traces are calculated live without touching entries", async () => {
  await reset();
  const dish = await createFood("Fixture lentil rice", "g", [180, 7, 32, 0.6]);
  const milk = await createFood("Fixture milk", "ml", [67, 3.5, 4.9, 3.6]);
  await log(dish.id, 300);
  await log(milk.id, 200, "ml");
  const before = await snapshot();
  const empty = await read();
  assert.equal(empty.by.FE.total, null);
  assert.equal(empty.by.FE.coveragePercent, 0);
  assert.deepEqual(empty.unmapped.map(item => [item.foodId, item.reason, item.kcal]), [[dish.id, "not_mapped", 540], [milk.id, "not_mapped", 134]]);

  const results = await set(
    { foodId: dish.id, status: "estimated", components: [{ code: "G100000", grams: 60 }, { code: "C100000", grams: 30 }] },
    { foodId: milk.id, unit: "ml", components: [{ code: "M100000", grams: 103 }] });
  assert.ok(results.every(result => result.ok), JSON.stringify(results));
  assert.deepEqual(results.map(result => result.macroWarnings), [[], []]);
  const { by, unmapped, warnings } = await read({ nutrients: ["FE", "VITC", "FASAT"] });
  assert.equal(by.FE.total, 7.2);
  assert.equal(by.FE.coveragePercent, 100);
  assert.equal(by.FE.estimatedPercent, 100, "milk adds a real zero");
  assert.deepEqual(by.FE.topSources.map(item => [item.foodId, item.amount, item.estimated]), [[dish.id, 7.2, true]]);
  assert.equal(by.FASAT.total, 4.76, "200 ml of milk weigh 206 g");
  assert.equal(by.FASAT.name, "Fettsäuren, gesättigt");
  assert.deepEqual([by.VITC.total, by.VITC.coveragePercent, by.VITC.traceEntries], [0, 100, 2]);
  assert.deepEqual([unmapped, warnings], [[], []]);
  assert.deepEqual(await snapshot(), before, "mapping changes neither foods nor entries");

  const [salted] = await set({ foodId: dish.id, revision: results[0].mapping.revision,
    components: [{ code: "G100000", grams: 60 }, { code: "C100000", grams: 30 }, { code: "R100000", grams: 1 }] });
  assert.equal(salted.ok, true, JSON.stringify(salted));
  const partial = (await read()).by.FE;
  assert.deepEqual([partial.total, partial.partialEntries, partial.coveragePercent], [7.2, 1, 19.9]);
  assert.equal((await call("get_nutrients", { nutrients: ["NOPE"] })).isError, true);
});

test("batches validate codes, units, revisions and empty lists per item", async () => {
  const rice = await createFood("Fixture rice", "g", [350, 7, 78, 1]);
  const creatine = await createFood("Fixture creatine", "g", [0, 0, 0, 0]);
  const component = [{ code: "C100000", grams: 100 }];
  const results = await set(
    { foodId: rice.id, components: [{ code: "X999999", grams: 100 }] },
    { foodId: rice.id, unit: "ml", components: component },
    { foodId: rice.id, components: [...component, ...component] },
    { foodId: creatine.id, status: "estimated", components: [] },
    { foodId: creatine.id, components: [] },
    { foodId: rice.id, components: [{ code: "G100000", grams: 100 }] },
    { foodId: rice.id, components: component });
  assert.deepEqual(results.map(result => result.ok || result.status), [422, 422, 400, 400, true, true, 409]);
  assert.match(results[0].error, /X999999/);
  assert.deepEqual(results[5].macroWarnings.map(item => item.macro), ["kcal", "carbs"], "a wrong reference is saved with a warning");
  const { revision } = results[5].mapping;
  const [fixed] = await set({ foodId: rice.id, revision, components: component });
  assert.deepEqual(fixed.macroWarnings, []);
  assert.equal((await set({ foodId: rice.id, revision, components: component }))[0].status, 409);
  const { retrieved } = await owner("search_nutrition_foods", { foodIds: [rice.id, creatine.id] });
  assert.deepEqual(retrieved[0].nutrientMapping, fixed.mapping);
  assert.deepEqual(retrieved[1].nutrientMapping.components, []);
});

test("changing a food between g and ml stops the calculation for new entries only", async () => {
  await reset();
  const food = await createFood("Fixture drink", "g", [65, 3.4, 4.8, 3.5]);
  await set({ foodId: food.id, components: [{ code: "G100000", grams: 100 }] });
  await log(food.id, 100);
  const { food: changed } = await owner("save_nutrition_food", { change: { action: "update", foodId: food.id, revision: food.revision,
    profile: { name: food.name, unit: "ml", source: "label", macros: food.macros } } });
  assert.equal(changed.unit, "ml");
  await log(food.id, 100, "ml");
  const mixed = await read();
  assert.equal(mixed.by.FE.total, 3);
  assert.equal(mixed.by.FE.coveragePercent, 50);
  assert.deepEqual(mixed.unmapped.map(item => [item.unit, item.reason]), [["ml", "unit_mismatch"]]);
});

test("a BLS re-import keeps mappings, updates results and reports codes that disappeared", async () => {
  await reset();
  const food = await createFood("Fixture reimport", "g", [350, 7, 78, 1]);
  await set({ foodId: food.id, components: [{ code: "C100000", grams: 100 }] });
  await log(food.id, 100);
  try {
    await importReference(reference.map(row => row[0] === "C100000" ? [...row.slice(0, 7), 5] : row));
    assert.equal((await read()).by.FE.total, 5);
    await importReference(reference.filter(row => row[0] !== "C100000"));
    const missing = await read();
    assert.deepEqual([missing.by.FE.total, missing.by.FE.coveragePercent], [null, 0]);
    assert.deepEqual(missing.warnings, [{ foodId: food.id, name: food.name, macros: [], missingCodes: ["C100000"] }]);
    await importReference([]);
    const without = await read();
    assert.deepEqual([without.referenceRelease, without.nutrients], [null, []]);
  } finally { await importReference(); }
  assert.equal((await read()).by.FE.total, 2);
});

test("accounts cannot read or change each other's components, and writing needs its scope", async () => {
  const food = await createFood("Fixture private", "g", [350, 7, 78, 1]);
  const item = { requestId: randomUUID(), foodId: food.id, unit: "g", status: "verified", components: [{ code: "C100000", grams: 100 }] };
  assert.equal((await foreign("set_food_components", { items: [item] })).structuredContent.results[0].status, 404);
  assert.equal((await owner("set_food_components", { items: [item] })).results[0].ok, true);
  assert.deepEqual((await foreign("search_nutrition_foods", { foodIds: [food.id] })).structuredContent.missingIds, [food.id]);
  await log(food.id, 100);
  const other = (await foreign("get_nutrients", { start: day, end: day })).structuredContent;
  assert.deepEqual([other.entries.total, other.nutrients[0].total], [0, null]);
  const denied = await readOnly("set_food_components", { items: [item] });
  assert.ok(denied.isError || denied.error, JSON.stringify(denied));
  assert.equal((await readOnly("get_nutrients", {})).isError, undefined);
});

test("retries replay the saved result, and a new food, its components and entry are atomic", async () => {
  await reset();
  const food = await createFood("Fixture retry", "g", [350, 7, 78, 1]);
  const input = { items: [{ requestId: randomUUID(), foodId: food.id, unit: "g", status: "verified", components: [{ code: "C100000", grams: 100 }] }] };
  const [first, second] = await Promise.all([owner("set_food_components", input), owner("set_food_components", input)]);
  assert.equal(first.results[0].ok, true, JSON.stringify(first));
  assert.deepEqual(second, first);
  assert.deepEqual(await owner("set_food_components", input), first);
  const changed = structuredClone(input);
  changed.items[0].components[0].grams = 90;
  assert.equal((await owner("set_food_components", changed)).results[0].status, 409);

  const newFood = { name: "Fixture atomic milk", unit: "ml", source: "label", referenceQuantity: 200,
    macros: { kcal: 134, protein: 7, carbs: 9.8, fat: 7.2 }, components: [{ code: "M100000", grams: 103 }] };
  const logging = (food) => ({ day, items: [{ requestId: randomUUID(), newFood: food, quantity: { value: 100, unit: "ml" } }] });
  const count = async () => (await pool.query("SELECT count(*)::int AS n FROM nutrition.foods WHERE name='Fixture atomic milk'")).rows[0].n;
  const broken = (await owner("log_nutrition", logging({ ...newFood, components: [{ code: "X999999", grams: 100 }] }))).results[0];
  assert.deepEqual([broken.ok, broken.status, broken.foodId], [false, 422, undefined]);
  assert.equal(await count(), 0);
  const booking = logging(newFood);
  const saved = (await owner("log_nutrition", booking)).results[0];
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.nutrientMapping.mapping.status, "estimated");
  assert.deepEqual(saved.nutrientMapping.macroWarnings, []);
  assert.deepEqual((await owner("log_nutrition", booking)).results[0], saved);
  assert.equal(await count(), 1);
  assert.equal((await read({ nutrients: ["FASAT"] })).by.FASAT.total, 1.03);
});

test("own values replace the components for past entries, without touching foods or entries", async () => {
  await reset();
  const rice = await createFood("Fixture enriched rice", "g", [350, 7, 78, 1]);
  await set({ foodId: rice.id, status: "estimated", components: [{ code: "C100000", grams: 50 }] });
  await log(rice.id, 200);
  const before = await snapshot();
  assert.deepEqual([(await read()).by.FE.total, (await read()).by.FE.estimatedPercent], [2, 100]);
  const [saved] = await own({ foodId: rice.id, nutrients: [value("FE", 10), value("VITC", null)] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual(saved.overrides.nutrients, [{ ...value("FE", 10), name: "Iron", unit: "mg" }, { ...value("VITC", null), name: "Vitamin C", unit: "mg" }]);
  const { by } = await read({ nutrients: ["FE", "VITC", "FASAT"] });
  assert.deepEqual([by.FE.total, by.FE.estimatedPercent, by.FE.coveragePercent], [20, 0, 100]);
  assert.deepEqual([by.VITC.total, by.VITC.unknownEntries], [null, 1]);
  assert.deepEqual([by.FASAT.total, by.FASAT.estimatedPercent], [1, 100]);
  const { retrieved: [found] } = await owner("search_nutrition_foods", { foodIds: [rice.id] });
  assert.deepEqual(found.nutrientOverrides, saved.overrides);
  assert.equal(found.nutrientMapping.components.length, 1);
  assert.deepEqual(await snapshot(), before);

  const [cleared] = await own({ foodId: rice.id, revision: saved.overrides.revision, nutrients: [] });
  assert.equal(cleared.overrides, null);
  assert.equal((await read()).by.FE.total, 2);
  assert.equal((await owner("search_nutrition_foods", { foodIds: [rice.id] })).retrieved[0].nutrientOverrides, null);
});

test("own values work without components, and missing nutrients lower the coverage", async () => {
  await reset();
  const drink = await createFood("Fixture vitamin drink", "ml", [20, 0, 5, 0]);
  await log(drink.id, 500, "ml");
  await own({ foodId: drink.id, unit: "ml", nutrients: [value("VITC", 16, "estimated")] });
  const { by, unmapped } = await read({ nutrients: ["FE", "VITC"] });
  assert.deepEqual([by.VITC.total, by.VITC.coveragePercent, by.VITC.estimatedPercent], [80, 100, 100]);
  assert.deepEqual([by.FE.total, by.FE.coveragePercent, by.FE.unknownEntries], [null, 0, 1]);
  assert.deepEqual(unmapped.map(item => [item.foodId, item.reason]), [[drink.id, "own_values_only"]]);
});

test("own value batches validate per item, keep accounts apart and replay retries", async () => {
  const food = await createFood("Fixture label", "g", [350, 7, 78, 1]);
  const results = await own(
    { foodId: food.id, nutrients: [value("NOPE", 1)] },
    { foodId: food.id, unit: "ml", nutrients: [value("FE", 1)] },
    { foodId: food.id, nutrients: [value("FE", 1), value("FE", 2)] },
    { foodId: food.id, nutrients: [value("ENERCC", 1)] },
    { foodId: food.id, nutrients: [value("FASAT", 101)] },
    { foodId: food.id, nutrients: [value("FE", 1), value("FASAT", 100)] },
    { foodId: food.id, nutrients: [value("FE", 2)] });
  assert.deepEqual(results.map(result => result.ok || result.status), [422, 422, 400, 400, 400, true, 409]);
  assert.equal((await call("set_food_nutrients", { items: [{ requestId: randomUUID(), foodId: food.id, unit: "g", nutrients: [value("FE", -1)] }] })).isError, true);

  const input = { items: [{ requestId: randomUUID(), foodId: food.id, unit: "g", revision: results[5].overrides.revision, nutrients: [value("FE", 3)] }] };
  const first = await owner("set_food_nutrients", input);
  assert.equal(first.results[0].ok, true, JSON.stringify(first));
  assert.deepEqual(await owner("set_food_nutrients", input), first);
  const changed = structuredClone(input);
  changed.items[0].nutrients[0].value = 4;
  assert.equal((await owner("set_food_nutrients", changed)).results[0].status, 409);
  assert.equal((await foreign("set_food_nutrients", { items: [{ ...input.items[0], requestId: randomUUID() }] })).structuredContent.results[0].status, 404);
  const denied = await readOnly("set_food_nutrients", input);
  assert.ok(denied.isError || denied.error, JSON.stringify(denied));
});
