import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

const user = "meal-owner", day = "2026-01-05";
let fixture, pool, app, headers, foreign, without, mcp, foreignMcp, readOnly;
const foods = {};
const macros = ([kcal, protein, carbs, fat]) => ({ kcal, protein, carbs, fat });

const send = (method, url, payload, as = headers) => app.inject({ method, url, headers: { ...browser, ...as }, payload });
async function ok(method, url, payload, as) {
  const response = await send(method, url, payload, as);
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}
const refused = async (status, method, url, payload, as) => {
  const response = await send(method, url, payload, as);
  assert.equal(response.statusCode, status, response.body);
  return response.json().error;
};
async function tool(name, args) {
  const result = await mcp(name, args);
  assert.ok(!result.isError && result.structuredContent, JSON.stringify(result));
  return result.structuredContent;
}
async function food(name, values, unit = "g", owner = user) {
  const id = randomUUID();
  await pool.query(`INSERT INTO nutrition.foods (user_id,id,name,unit,kcal,protein,carbs,fat,source,revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Etikett','r')`, [owner, id, name, unit, ...values]);
  return id;
}
const fixed = (foodId, quantity, unit = "g") => ({ foodId, unit, quantity, mode: "fixed" });
const flexible = (foodId, quantity, minimum, maximum, step, unit = "g") => ({ foodId, unit, quantity, mode: "flexible", minimum, maximum, step });
const follows = (foodId, quantity, position, unit = "g") => ({ foodId, unit, quantity, mode: "follows", follows: position });
const pan = () => [fixed(foods.beef, 400), flexible(foods.rice, 200, 100, 300, 10), flexible(foods.honey, 40, 20, 60, 5),
  follows(foods.soy, 45, 2, "ml"), flexible(foods.egg, 100, 0, 200, 50)];
const create = (name = "Rice pan", items = pan()) => ok("POST", "/nutrition/meals", { name, notes: "Fixture notes", items });
const entries = async (owner = user) => (await pool.query("SELECT food_id,quantity,unit,kcal,day::text,consumed_at,booking_id FROM nutrition.entries WHERE user_id=$1 ORDER BY quantity DESC", [owner])).rows;
const suggest = (body, as) => ok("POST", "/nutrition/plans/suggest", { day, ...body }, as);
const log = (body, as) => ok("POST", "/nutrition/plans/log", { requestId: randomUUID(), day, ...body }, as);
const amount = (foodId, quantity, unit = "g") => ({ foodId, unit, quantity });
const adjustable = (items) => items.map(({ foodId, unit, quantity, savedQuantity, range, follows, snack, locked }) => ({ foodId, unit, quantity, savedQuantity, range, follows, snack, locked }));
const clear = () => pool.query("DELETE FROM nutrition.meals WHERE user_id=$1", [user]);
const reset = () => pool.query("DELETE FROM nutrition.days WHERE user_id=$1", [user]);

before(async () => {
  fixture = await disposablePostgres();
  ({ pool } = fixture);
  app = await fixture.startApp();
  const connect = async (as, scope) => {
    const { access_token: token } = await oauth(app).connect(as, scope);
    return async (name, args) => {
      const response = await rpc(app, token, "tools/call", { name, arguments: args });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().result ?? response.json();
    };
  };
  ({ headers } = await signIn(app, await seedAccount(pool, user, { nutrition: true })));
  ({ headers: foreign } = await signIn(app, await seedAccount(pool, "meal-other", { nutrition: true })));
  ({ headers: without } = await signIn(app, await seedAccount(pool, "meal-none", {})));
  mcp = await connect(headers, "nutrition:read nutrition:write");
  foreignMcp = await connect(foreign, "nutrition:read nutrition:write");
  readOnly = await connect(headers, "nutrition:read");
  foods.beef = await food("Minced beef", [294, 18, 0, 25]);
  foods.rice = await food("Rice, dry", [360, 7, 80, 0.7]);
  foods.honey = await food("Honey", [304, 0.3, 82, 0]);
  foods.soy = await food("Soy sauce", [66, 6.3, 5.47, 0.88], "ml");
  foods.egg = await food("Egg", [143, 12.6, 0.7, 9.5]);
  foods.foreign = await food("Foreign food", [100, 1, 1, 1], "g", "meal-other");
  await pool.query("INSERT INTO nutrition.targets (user_id,kcal,protein,fat) VALUES ($1,2400,110,105)", [user]);
  await pool.query("INSERT INTO nutrition.target_history (user_id,effective_day,kcal,protein,carbs,fat) VALUES ($1,'2026-01-01',2400,110,260,105)", [user]);
});
after(() => fixture?.close());

test("a meal is saved, read, replaced and deleted with its revision", async () => {
  const meal = await create();
  assert.deepEqual(meal.items.map(item => [item.position, item.name, item.mode, item.quantity, item.follows]),
    [[0, "Minced beef", "fixed", 400, null], [1, "Rice, dry", "flexible", 200, null], [2, "Honey", "flexible", 40, null], [3, "Soy sauce", "follows", 45, 2], [4, "Egg", "flexible", 100, null]]);
  assert.deepEqual(meal.totals, { kcal: 2190.3, protein: 101.56, carbs: 195.96, fat: 111.3 });
  assert.deepEqual((await ok("GET", "/nutrition/meals")).meals, [meal]);
  const url = "/nutrition/meals/" + meal.id;
  assert.match(await refused(409, "PUT", url, { name: "Late", revision: "old", items: pan() }), /changed/);
  const next = await ok("PUT", url, { name: "Beef only", revision: meal.revision, items: [fixed(foods.beef, 250)] });
  assert.deepEqual([next.id, next.name, next.notes, next.items.length], [meal.id, "Beef only", "Fixture notes", 1]);
  assert.deepEqual([meal.effort, meal.macroType, next.macroType], ["normal", "fat", "fat"]);
  assert.notEqual(next.revision, meal.revision);
  await refused(409, "DELETE", `${url}?revision=${meal.revision}`);
  assert.equal((await send("DELETE", `${url}?revision=${next.revision}`)).statusCode, 204);
  assert.deepEqual((await ok("GET", "/nutrition/meals")).meals, []);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.meal_items")).rowCount, 0);
  await refused(404, "DELETE", `${url}?revision=${next.revision}`);
});

test("rules that cannot work are refused and name the ingredient", async () => {
  const save = (items, status = 422) => refused(status, "POST", "/nutrition/meals", { name: "Invalid", items });
  assert.match(await save([flexible(foods.rice, 90, 100, 300, 10)]), /Rice, dry/);
  assert.match(await save([flexible(foods.rice, 100, 100, 100, 10)]), /maximum of Rice, dry/);
  assert.match(await save([fixed(foods.beef, 400), follows(foods.soy, 45, 0, "ml")]), /Soy sauce/);
  assert.match(await save([follows(foods.soy, 45, 0, "ml")]), /Soy sauce/);
  assert.match(await save([flexible(foods.rice, 200, 100, 300, 10), follows(foods.honey, 10, 0), follows(foods.soy, 10, 1, "ml")]), /Soy sauce/, "no chains");
  assert.match(await save([fixed(foods.soy, 45, "g")]), /Soy sauce is measured in ml/);
  assert.match(await save(Array(7).fill(flexible(foods.rice, 200, 100, 300, 10))), /At most 6/);
  assert.match(await save([fixed(await food("Unknown fat", [100, 1, 1, null]), 100)]), /Unknown fat/);
  await save([], 400);
  await save(Array(21).fill(fixed(foods.rice, 10)), 400);
  await save([{ foodId: foods.rice, unit: "g", quantity: 100, mode: "flexible" }], 400);
  await save([fixed(foods.foreign, 100)], 404);
  assert.deepEqual((await ok("GET", "/nutrition/meals")).meals, []);
});

test("web and MCP suggest the same plans and write nothing", async () => {
  await reset();
  await clear();
  const meal = await create();
  const web = await suggest();
  assert.deepEqual([web.day, web.mealsLeft, web.target], [day, 1, macros([2400, 110, 260, 105])], "a day without entries has its whole target left");
  assert.equal(web.plans.length, 1);
  const [plan] = web.plans;
  assert.deepEqual([plan.meals, plan.good, plan.misses, plan.items.map(item => item.name)],
    [[{ mealId: meal.id, name: "Rice pan", effort: "normal" }], true, [], ["Minced beef", "Rice, dry", "Honey", "Soy sauce", "Egg"]]);
  assert.deepEqual(plan.items[1].range, { minimum: 160, maximum: 240, step: 10 });
  assert.deepEqual([plan.items[0].locked, plan.items[1].locked, plan.items[3].follows], [true, false, 2]);
  const viaMcp = await tool("suggest_meals", { day });
  assert.deepEqual(viaMcp.plans, web.plans.map(plan => ({ ...plan, items: plan.items.map(({ foodId, name, unit, quantity, pieces, snack, mealId }) => ({ foodId, name, unit, quantity, pieces, snack, mealId })) })));
  assert.deepEqual(viaMcp.target, web.target);
  assert.deepEqual(await entries(), []);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.days WHERE user_id=$1", [user])).rowCount, 0);
});

test("the target follows meals still to come, planned calories or an own number", async () => {
  await reset();
  const target = async (body) => (await suggest(body)).target;
  assert.deepEqual(await target({ mealsLeft: 2 }), macros([1200, 55, 130, 52.5]));
  assert.deepEqual(await target({ plannedKcal: 400 }), macros([2000, 110, 160, 105]), "protein and fat stay");
  assert.deepEqual(await target({ mealsLeft: 2, plannedKcal: 400 }), macros([1000, 55, 80, 52.5]));
  assert.deepEqual(await target({ plannedKcal: 5000 }), macros([0, 110, 0, 105]), "never below zero");
  assert.deepEqual(await target({ target: 600 }), macros([600, 27.5, 65, 26.25]));
  for (const body of [{ target: 600, mealsLeft: 2 }, { target: 600, plannedKcal: 100 }, { mealsLeft: 0 }, { plannedKcal: -1 }, { effort: "hard" }])
    await refused(400, "POST", "/nutrition/plans/suggest", { day, ...body });
  assert.equal((await mcp("suggest_meals", { day, target: 600, mealsLeft: 2 })).isError, true);

  await pool.query("UPDATE nutrition.foods SET snack=true WHERE id=$1", [foods.honey]);
  await clear();
  await create("Beef", [flexible(foods.beef, 200, 100, 300, 10)]);
  const [normal] = (await suggest({ mealsLeft: 2 })).plans, [last] = (await suggest()).plans;
  assert.deepEqual(normal.items.map(item => [item.name, item.quantity]), [["Minced beef", 200]], "normal size, no snack");
  assert.ok(last.items.some(item => item.snack && item.name === "Honey"));
  await pool.query("UPDATE nutrition.foods SET snack=false WHERE id=$1", [foods.honey]);

  // More was eaten than planned, or it is not known how much.
  await ok("POST", "/nutrition/entries", { bookingId: randomUUID(), foodId: foods.rice, day, quantity: 1000 });
  const over = await suggest();
  assert.deepEqual([over.target.kcal, over.target.carbs, over.plans, over.note], [0, 0, [], "No calories are left for this day."]);
  const viaMcp = await tool("suggest_meals", { day });
  assert.deepEqual([viaMcp.plans, viaMcp.note], [[], over.note], "rule 4: no plans, and the answer says why");
  assert.ok(!("note" in await suggest({ target: 600 })));
  await pool.query("UPDATE nutrition.entries SET fat=NULL WHERE user_id=$1", [user]);
  assert.match(await refused(422, "POST", "/nutrition/plans/suggest", { day }), /unknown/);
  assert.equal((await suggest({ target: 600 })).target.kcal, 600, "an own number does not need the rest of the day");
  await reset();
});

test("exclusions, effort, chosen meals and snacks decide what is suggested", async () => {
  await reset();
  await clear();
  const nuts = await food("Fixture nuts", [600, 20, 15, 50]), juice = await food("Fixture juice", [45, 1, 10, 0], "ml");
  await pool.query("UPDATE nutrition.foods SET snack=true WHERE id=ANY($1)", [[nuts, juice, foods.egg]]);
  for (const [quantity, at] of [[50, "2025-12-01"], [250, "2025-12-02"], [250, "2025-12-03"], [300, "2025-12-04"], [900, "2025-06-01"]])
    await ok("POST", "/nutrition/entries", { bookingId: randomUUID(), foodId: juice, day: at, quantity });
  const quick = await ok("POST", "/nutrition/meals", { name: "Quick rice", effort: "quick", items: [flexible(foods.rice, 200, 100, 300, 10)] });
  const long = await ok("POST", "/nutrition/meals", { name: "Slow eggs", effort: "elaborate", items: [flexible(foods.egg, 300, 100, 500, 50)] });
  assert.equal(quick.effort, "quick");
  const kept = await ok("PUT", "/nutrition/meals/" + quick.id, { name: "Quick rice", revision: quick.revision, items: quick.items });
  assert.equal(kept.effort, "quick", "an update without effort keeps it");
  const names = ({ plans }) => plans.map(plan => plan.name).sort();
  assert.deepEqual(names(await suggest()), ["Quick rice", "Quick rice + Slow eggs", "Slow eggs"]);
  assert.deepEqual(names(await suggest({ effort: "normal" })), ["Quick rice"]);
  assert.deepEqual(names(await suggest({ mealIds: [long.id] })), ["Slow eggs"]);
  const without = await suggest({ excludeFoodIds: [foods.egg.toUpperCase(), nuts] });
  assert.deepEqual(names(without), ["Quick rice"]);
  assert.deepEqual(without.skipped, [{ mealId: long.id, name: "Slow eggs", reason: "Contains Egg." }]);
  assert.ok(without.plans[0].items.every(item => ![foods.egg, nuts].includes(item.foodId)));
  const all = [...(await suggest()).plans, ...without.plans];
  for (const plan of all) {
    assert.equal(new Set(plan.items.map(item => item.foodId)).size, plan.items.length, "a snack is never in the meal already");
    assert.ok(plan.items.filter(item => item.snack).length <= 3);
  }
  const poured = async () => { const { range, savedQuantity } = (await suggest()).plans.flatMap(plan => plan.items).find(item => item.foodId === juice); return [range, savedQuantity]; };
  assert.deepEqual(await poured(), [{ minimum: 200, maximum: 500, step: 50 }, 350], "the default portion, whatever was logged");
  await pool.query("UPDATE nutrition.foods SET snack_minimum=300,snack_maximum=400 WHERE id=$1", [juice]);
  assert.deepEqual(await poured(), [{ minimum: 300, maximum: 400, step: 50 }, 350], "rule 1: the portion of the food");
  await pool.query("UPDATE nutrition.foods SET snack=false WHERE user_id=$1", [user]);
  await pool.query("DELETE FROM nutrition.days WHERE user_id=$1", [user]);
});

test("a changed plan keeps locks and refits the rest", async () => {
  await reset();
  await clear();
  await create();
  const { plans: [plan] } = await suggest();
  const items = adjustable(plan.items);
  items[1] = { ...items[1], quantity: 100, locked: true };
  const extra = await food("Fixture bread", [250, 8, 48, 2]);
  items.push({ ...amount(extra, 80), savedQuantity: 80, range: null, follows: null, snack: false, locked: true });
  const changed = await ok("POST", "/nutrition/plans/adjust", { day, target: 2000, items });
  assert.deepEqual([changed.items[0].quantity, changed.items[1].quantity, changed.items[5].quantity, changed.items[5].name], [400, 100, 80, "Fixture bread"]);
  assert.ok(changed.items[4].quantity <= 150);
  assert.equal(changed.target.kcal, 2000);
  await refused(400, "POST", "/nutrition/plans/adjust", { day, items: [{ ...items[3], follows: 0 }] });
  await refused(400, "POST", "/nutrition/plans/adjust", { day, items: [] });
  await refused(404, "POST", "/nutrition/plans/adjust", { day, items: [{ ...items[0], foodId: foods.foreign }] });
  assert.deepEqual((await ok("GET", "/nutrition/meals")).meals[0].items[1].quantity, 200, "the saved meal is unchanged");
});

test("logging saves exactly the given foods once, all or none", async () => {
  await reset();
  const meal = await create("Log me");
  const url = "/nutrition/plans/log";
  await pool.query("UPDATE nutrition.foods SET amount_per_piece=60 WHERE id=$1", [foods.egg]);
  const items = [amount(foods.beef, 400), amount(foods.rice, 233), { ...amount(foods.egg, 180), pieces: 3 }, amount(foods.soy, 45, "ml"), amount(foods.honey, 0)];
  const request = { requestId: randomUUID(), day, time: "18:30", mealId: meal.id, items };
  const first = await ok("POST", url, request);
  assert.deepEqual(first.entries.map(entry => [entry.name, entry.quantity, entry.unit, entry.mealId, entry.mealName]),
    [["Minced beef", 400, "g"], ["Rice, dry", 233, "g"], ["Egg", 180, "g"], ["Soy sauce", 45, "ml"]].map(row => [...row, meal.id, "Log me"]));
  assert.deepEqual(first.entries.map(entry => entry.loggedQuantity), [null, null, { value: 3, unit: "piece", baseAmountPerUnit: 60, estimated: true }, null]);
  assert.equal(new Set(first.entries.map(entry => entry.bookingId)).size, 4);
  assert.equal(new Set(first.entries.map(entry => entry.createdAt)).size, 1, "one logging shares its creation time");
  assert.ok(first.entries.every(entry => entry.consumedAt === "2026-01-05T17:30:00.000Z"));
  assert.equal(first.balance.count, 4);
  assert.deepEqual((await ok("POST", url, request)).entries, first.entries, "a retry returns the first result");
  assert.match(await refused(409, "POST", url, { ...request, items: [amount(foods.beef, 1)] }), /different details/);
  assert.equal((await entries()).length, 4);

  // The last food fails, so none is saved.
  const fails = (status, last) => refused(status, "POST", url, { ...request, requestId: randomUUID(), items: [amount(foods.beef, 100), last] });
  await fails(400, amount(foods.rice, 0.001));
  await fails(404, amount(foods.foreign, 5));
  assert.match(await fails(422, amount(foods.rice, 5, "ml")), /Rice, dry is now measured in g/);
  assert.match(await fails(422, { ...amount(foods.egg, 100), pieces: 3 }), /3 pieces of Egg are 180 g, not 100 g/);
  await refused(404, "POST", url, { ...request, requestId: randomUUID(), mealId: randomUUID() });
  await refused(422, "POST", url, { ...request, requestId: randomUUID(), items: items.map(({ pieces: _pieces, ...item }) => ({ ...item, quantity: 0 })) });
  assert.equal((await entries()).length, 4);

  // Deleting the meal only clears the link.
  const saved = await entries();
  assert.equal((await send("DELETE", `/nutrition/meals/${meal.id}?revision=${meal.revision}`)).statusCode, 204);
  assert.deepEqual(await entries(), saved);
  const { entries: left } = await ok("GET", "/nutrition/day?date=" + day);
  assert.ok(left.length === 4 && left.every(entry => entry.mealId === null && entry.mealName === null));
  assert.deepEqual((await ok("POST", url, request)).entries, first.entries, "also after the meal is gone");
  assert.equal((await tool("get_nutrients", { start: day, end: day })).entries.total, 4);
  await pool.query("UPDATE nutrition.foods SET amount_per_piece=NULL WHERE id=$1", [foods.egg]);
  await reset();
});

test("often logged meals come first, one from yesterday later", async () => {
  await reset();
  await clear();
  const same = [flexible(foods.rice, 130, 100, 300, 10), fixed(foods.beef, 100)];
  const [often, yesterday, never] = [await create("Often", same), await create("Yesterday", same), await create("Never", same)];
  for (const at of ["2025-12-20", "2025-12-22"]) await log({ day: at, mealId: often.id, items: [amount(foods.rice, 200), amount(foods.egg, 60)] });
  await log({ day: "2026-01-04", mealId: yesterday.id, items: [amount(foods.rice, 200)] });
  await log({ day: "2025-01-04", mealId: never.id, items: [amount(foods.rice, 200)] });
  const { plans } = await suggest({ mealsLeft: 3, plannedKcal: 0 });
  assert.ok(plans.every(plan => plan.good), JSON.stringify(plans.map(plan => plan.misses)));
  assert.deepEqual(plans.map(plan => plan.name), ["Often", "Never", "Yesterday"], "logged over 90 days ago does not count");
  await reset();
});

test("a meal logged for today without a time was eaten now", async () => {
  await reset();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format();
  const items = [amount(foods.egg, 60)];
  assert.ok((await log({ items, day: today })).entries[0].consumedAt);
  assert.equal((await log({ items })).entries[0].consumedAt, null);
  assert.equal((await log({ items, day: today, time: null })).entries[0].consumedAt, null);
  const viaMcp = await tool("log_meal", { requestId: randomUUID(), items });
  assert.deepEqual([viaMcp.entries[0].day, viaMcp.entries[0].consumedAt, viaMcp.entries[0].mealId], [today, null, null], "an omitted time stays unknown");
  await reset();
});

test("a food with another unit keeps its meal out until its amount is saved again", async () => {
  await clear();
  const milk = await food("Fixture milk", [64, 3.4, 4.8, 3.5]);
  const meal = await create("Milk", [fixed(milk, 200), flexible(foods.rice, 100, 50, 150, 5)]);
  await create("Rice", [flexible(foods.rice, 200, 100, 300, 10)]);
  await pool.query("UPDATE nutrition.foods SET unit='ml' WHERE user_id=$1 AND id=$2", [user, milk]);
  const opened = (await ok("GET", "/nutrition/meals")).meals.find(item => item.id === meal.id);
  assert.deepEqual([opened.totals, opened.macroType, opened.items[0].unit, opened.items[0].foodUnit], [null, null, "g", "ml"]);
  const { plans, skipped } = await tool("suggest_meals", { day });
  assert.deepEqual(plans.map(plan => plan.name), ["Rice"], "the other meals are still suggested");
  assert.deepEqual([skipped.length, skipped[0].mealId], [1, meal.id]);
  assert.match(skipped[0].reason, /Fixture milk/);
  await ok("PUT", "/nutrition/meals/" + meal.id, { name: "Milk", revision: meal.revision, items: [fixed(milk, 200, "ml")] });
  assert.deepEqual((await suggest({ target: 128 })).skipped, []);
});

test("other accounts and missing permissions see and change nothing", async () => {
  const meal = await create("Private");
  const url = "/nutrition/meals/" + meal.id;
  const plan = { requestId: randomUUID(), day, mealId: meal.id, items: [amount(foods.beef, 100)] };
  assert.deepEqual((await ok("GET", "/nutrition/meals", undefined, foreign)).meals, []);
  await refused(404, "PUT", url, { name: "Mine", revision: meal.revision, items: [fixed(foods.foreign, 10)] }, foreign);
  await refused(404, "DELETE", `${url}?revision=${meal.revision}`, undefined, foreign);
  assert.deepEqual((await suggest({ mealIds: [meal.id] }, foreign)).plans, []);
  await refused(404, "POST", "/nutrition/plans/log", plan, foreign);
  await refused(404, "POST", "/nutrition/plans/log", { ...plan, items: [amount(foods.foreign, 100)] }, foreign);
  await refused(404, "POST", "/nutrition/meals", { name: "Mine", items: [fixed(foods.beef, 10)] }, foreign);
  assert.deepEqual((await foreignMcp("get_meals", {})).structuredContent.items, []);
  assert.deepEqual((await foreignMcp("suggest_meals", { mealIds: [meal.id] })).structuredContent.skipped, [{ mealId: meal.id, name: null, reason: "Meal not found." }]);
  assert.equal((await foreignMcp("log_meal", plan)).isError, true);
  assert.deepEqual(await entries("meal-other"), []);
  assert.equal((await readOnly("get_meals", { mealIds: [meal.id] })).structuredContent.total, 1);
  for (const [name, args] of [["log_meal", plan], ["save_meal", { change: { action: "delete", mealId: meal.id, revision: meal.revision } }]]) {
    const result = await readOnly(name, args);
    assert.ok(result.isError || result.error, name);
  }
  assert.equal((await send("GET", "/nutrition/meals", undefined, without)).statusCode, 403);
  assert.equal((await app.inject({ url: "/nutrition/meals", headers: browser })).statusCode, 401);
});

test("an assistant saves logged food as a meal and logs a suggestion unchanged", async () => {
  await reset();
  const logged = [];
  for (const [foodId, quantity] of [[foods.rice, 100], [foods.beef, 300], [foods.egg, 120]])
    logged.push(await ok("POST", "/nutrition/entries", { bookingId: randomUUID(), foodId, day, quantity }));
  await pool.query("UPDATE nutrition.foods SET amount_per_piece=60 WHERE id=$1", [foods.egg]);
  logged.push(await ok("POST", "/nutrition/entries", { bookingId: randomUUID(), foodId: foods.egg, day, pieces: 2 }));
  const change = { action: "create", requestId: randomUUID(), name: "From today", entryIds: logged.map(entry => entry.id) };
  const { meal } = await tool("save_meal", { change });
  assert.deepEqual(meal.items.map(({ quantity, mode, minimum, maximum, step }) => [quantity, mode, minimum, maximum, step]), [
    [100, "flexible", 50, 150, 5], [300, "flexible", 150, 450, 10], [120, "flexible", 60, 180, 5], [120, "flexible", 60, 180, 60]]);
  assert.equal((await tool("save_meal", { change })).meal.id, meal.id, "a retry creates no second meal");
  assert.equal((await tool("get_meals", { query: "from today" })).total, 1);
  await reset();
  const { plans: [fit] } = await tool("suggest_meals", { mealIds: [meal.id], day, target: 1500 });
  assert.deepEqual(fit.items.filter(item => item.foodId === foods.egg).map(item => item.pieces === null ? item.quantity % 5 : item.pieces % 1), [0, 0], "counted food stays in whole pieces");
  const { entries: saved, balances } = await tool("log_meal", { requestId: randomUUID(), day, items: fit.items });
  assert.deepEqual(saved.map(entry => [entry.foodId, entry.quantity, entry.unit]), fit.items.filter(item => item.quantity).map(item => [item.foodId, item.quantity, item.unit]));
  assert.ok(Math.abs(balances[0].totals.kcal - fit.totals.kcal) < 0.1);
  const { meal: renamed } = await tool("save_meal", { change: { action: "update", mealId: meal.id, revision: meal.revision, name: "Renamed", items: meal.items } });
  assert.deepEqual([renamed.name, renamed.items], ["Renamed", meal.items], "the items of get_meals can be sent back");
  for (const extra of [{}, { items: pan(), entryIds: change.entryIds }])
    assert.equal((await mcp("save_meal", { change: { action: "create", requestId: randomUUID(), name: "Neither", ...extra } })).isError, true);
  assert.deepEqual(await tool("save_meal", { change: { action: "delete", mealId: meal.id, revision: renamed.revision } }), { deleted: meal.id });
  await reset();
});

test("meals work through the Notion Command Inbox and belong to the export", async () => {
  await reset();
  const { executeInboxTool } = await import("../../dist/src/domains/notion/inbox-tools.js");
  await pool.query(`INSERT INTO core.notion_connections(user_id,token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_scopes,command_permission_source_id,command_permission_revision)
    VALUES($1,$2,$3,$4,$5,true,$6,$4,$7)`, [user, "fixture-token", randomUUID(), randomUUID(), randomUUID(), ["nutrition:read", "nutrition:write"], randomUUID()]);
  const invoke = async (action, input, requestId = randomUUID()) => (await executeInboxTool(user, { action, requestId, input })).data;
  const meal = await create("Inbox meal");
  const { items: [read] } = await invoke("get_meals", { query: "inbox meal", limit: 25, offset: 0 });
  assert.equal(read.id, meal.id);
  assert.ok(!("notes" in read), "saved notes are not exported to Notion");
  const { plans: [fit] } = await invoke("suggest_meals", { mealIds: [meal.id], day });
  const input = { requestId: randomUUID(), mealId: meal.id, day, items: fit.items };
  const { entries: saved } = await invoke("log_meal", input);
  assert.equal(saved.length, 5);
  assert.deepEqual((await tool("log_meal", input)).entries.map(entry => entry.id), saved.map(entry => entry.id), "both ways share the request ID");
  const { meal: renamed } = await invoke("save_meal", { change: { action: "update", mealId: meal.id, revision: meal.revision, name: "Inbox pan", items: pan() } });
  assert.equal((await tool("get_meals", { mealIds: [meal.id] })).items[0].notes, "Fixture notes", "an update without notes keeps them");
  const exported = (await ok("GET", "/account/export/nutrition")).data.meals.find(item => item.id === meal.id);
  assert.deepEqual([exported.name, exported.revision, exported.items.length, exported.effort], ["Inbox pan", renamed.revision, 5, "normal"]);
});

test("a snack is marked in the catalog and stays marked", async () => {
  const profile = { name: "Fixture bar", unit: "g", macros: macros([400, 10, 60, 10]), source: "Etikett", brand: "", category: "", notes: "" };
  const saved = await ok("POST", "/nutrition/foods", { ...profile, snack: true });
  assert.equal(saved.snack, true);
  assert.equal((await ok("PATCH", "/nutrition/foods/" + saved.id, { ...profile, revision: saved.revision })).snack, true, "an older client keeps it");
  assert.equal((await ok("POST", "/nutrition/foods", profile)).snack, false);
  const { food: viaMcp } = await tool("save_nutrition_food", { change: { action: "create", requestId: randomUUID(), profile: { ...profile, name: "MCP bar", source: "label", snack: true } } });
  assert.equal(viaMcp.snack, true);
});

test("rule 1: the snack portion is saved with the food in the web app and over MCP", async () => {
  const profile = { name: "Fixture wafer", unit: "g", macros: macros([500, 6, 60, 26]), source: "Etikett", brand: "", category: "", notes: "", amountPerPiece: 20 };
  const portion = food => [food.snack, food.snackMinimum, food.snackMaximum];
  const plain = await ok("POST", "/nutrition/foods", profile);
  assert.deepEqual(portion(plain), [false, null, null]);
  const url = "/nutrition/foods/" + plain.id;
  const save = (more, status) => status ? refused(status, "PATCH", url, { ...profile, ...more }) : ok("PATCH", url, { ...profile, ...more });
  assert.deepEqual(portion(await save({ snack: true })), [true, 20, 40], "two pieces are the most below 250 kcal");
  assert.deepEqual(portion(await save({ snackMinimum: 40, snackMaximum: 100 })), [true, 40, 100]);
  assert.deepEqual(portion(await save({})), [true, 40, 100], "an older client keeps it");
  assert.deepEqual(portion(await save({ snackMaximum: 60 })), [true, 40, 60]);
  assert.match(await save({ snackMinimum: 80 }, 422), /smallest snack portion/);
  await save({ snackMinimum: 0 }, 400);
  assert.deepEqual(portion(await save({ snackMinimum: null, snackMaximum: null })), [true, 20, 40], "back to the default");
  assert.deepEqual(portion(await save({ unit: "ml", amountPerPiece: null })), [true, 50, 50], "another unit starts over");
  const { food: viaMcp } = await tool("save_nutrition_food", { change: { action: "create", requestId: randomUUID(), profile: { ...profile, name: "MCP wafer", source: "label", snack: true, snackMinimum: 60, snackMaximum: 80 } } });
  assert.deepEqual(portion(viaMcp), [true, 60, 80]);
  assert.equal((await mcp("save_nutrition_food", { change: { action: "create", requestId: randomUUID(), profile: { ...profile, name: "MCP wafer 2", source: "label", snackMinimum: 90, snackMaximum: 80 } } })).isError, true);
  await assert.rejects(pool.query("UPDATE nutrition.foods SET snack_maximum=NULL WHERE id=$1", [viaMcp.id]), /foods_snack_portion_check/);
  await pool.query("UPDATE nutrition.foods SET snack=false WHERE user_id=$1", [user]);
});

test("rule 3: two meals of one plan are logged under their own meal", async () => {
  await reset();
  await clear();
  const oats = await food("Fixture oats", [370, 13, 59, 7]);
  const rice = await create("Rice bowl", [flexible(foods.rice, 150, 100, 200, 10), fixed(foods.beef, 100)]);
  const porridge = await create("Porridge", [flexible(oats, 100, 50, 150, 10), fixed(foods.honey, 20)]);
  const { plans: [plan] } = await tool("suggest_meals", { day, target: 1300 });
  assert.deepEqual(plan.meals.map(meal => meal.mealId).sort(), [rice.id, porridge.id].sort());
  const input = { requestId: randomUUID(), day, items: [...plan.items, { ...amount(foods.egg, 60), mealId: null }] };
  const { entries: saved } = await tool("log_meal", input);
  const mealOf = Object.fromEntries(saved.map(entry => [entry.foodId, entry.mealName]));
  assert.deepEqual(mealOf, { [foods.rice]: "Rice bowl", [foods.beef]: "Rice bowl", [oats]: "Porridge", [foods.honey]: "Porridge", [foods.egg]: null });
  assert.deepEqual((await tool("log_meal", input)).entries.map(entry => entry.id), saved.map(entry => entry.id));
  const day0 = await ok("GET", "/nutrition/day?date=" + day);
  assert.equal(new Set(day0.entries.map(entry => entry.createdAt)).size, 1);
  const uses = await pool.query("SELECT meal_id,count(DISTINCT created_at)::int AS uses FROM nutrition.entries WHERE user_id=$1 AND meal_id IS NOT NULL GROUP BY 1", [user]);
  assert.deepEqual(uses.rows.map(row => row.uses), [1, 1], "both meals count as eaten once");
  await refused(404, "POST", "/nutrition/plans/log", { requestId: randomUUID(), day, items: [amount(foods.egg, 60), { ...amount(foods.rice, 50), mealId: randomUUID() }] });
  const web = await log({ mealId: rice.id, items: [amount(foods.rice, 100), { ...amount(foods.egg, 60), mealId: null }] });
  assert.deepEqual(web.entries.map(entry => entry.mealId), [rice.id, null], "the meal of the request is only the default");
  await reset();
});

test("rule 5: locked foods over MCP, in a meal or not", async () => {
  await reset();
  await clear();
  const meal = await create();
  await pool.query("UPDATE nutrition.foods SET amount_per_piece=60 WHERE id=$1", [foods.egg]);
  const bread = await food("Fixture toast", [250, 8, 48, 2]);
  const locked = (...lockedFoods) => ({ day, target: 2000, lockedFoods });
  const { plans: [plan] } = await tool("suggest_meals", locked(amount(foods.rice, 90), { foodId: foods.egg, quantity: 4, unit: "piece" }, amount(bread, 70)));
  assert.deepEqual(plan.items.map(item => [item.name, item.quantity, item.mealId]).filter(([name]) => ["Rice, dry", "Egg", "Fixture toast"].includes(name)),
    [["Rice, dry", 90, meal.id], ["Egg", 240, meal.id], ["Fixture toast", 70, meal.id]]);
  const refusedFor = async input => { const result = await mcp("suggest_meals", input); assert.equal(result.isError, true); return JSON.stringify(result.content); };
  assert.match(await refusedFor(locked(amount(foods.rice, 90, "ml"))), /measured in g/);
  assert.match(await refusedFor(locked({ foodId: foods.rice, quantity: 1, unit: "piece" })), /no piece size/);
  assert.match(await refusedFor(locked(amount(foods.foreign, 90))), /Food not found/);
  assert.match(await refusedFor(locked(amount(foods.rice, 90), amount(foods.rice, 80))), /once/);
  assert.match(await refusedFor({ ...locked(amount(foods.rice, 90)), excludeFoodIds: [foods.rice] }), /both locked and excluded/);
  assert.deepEqual((await ok("GET", "/nutrition/meals")).meals[0].items[1].quantity, 200, "the saved meal is unchanged");
  await pool.query("UPDATE nutrition.foods SET amount_per_piece=NULL WHERE id=$1", [foods.egg]);
});
