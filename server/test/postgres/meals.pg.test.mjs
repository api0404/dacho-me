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

test("web and MCP fit to the same amounts and write nothing", async () => {
  await reset();
  const meal = await create();
  const url = `/nutrition/meals/${meal.id}/fit`;
  const target = macros([2000, 90, 200, 100]);
  const rest = await ok("POST", url, { target });
  assert.deepEqual(rest.items.map(item => item.quantity), [400, 190, 40, 45, 0]);
  assert.deepEqual([rest.status, rest.day, rest.items[4].limit, rest.items[1].savedQuantity], ["fits", null, "minimum", 200]);
  const { results: [{ ok: fitted, ...viaMcp }] } = await tool("fit_meals", { mealIds: [meal.id], target });
  assert.equal(fitted, true);
  assert.deepEqual({ day: null, target, ...viaMcp }, rest);
  // What is left of a day without entries is its target.
  const whole = await ok("POST", url, { day });
  assert.deepEqual([whole.day, whole.target, whole.items.map(item => item.quantity)], [day, macros([2400, 110, 260, 105]), [400, 280, 40, 45, 50]]);
  assert.deepEqual((await tool("fit_meals", { day })).results[0].items, whole.items);
  assert.deepEqual((await ok("POST", url, { day, share: 0.5 })).target, macros([1200, 55, 130, 52.5]));
  const above = await ok("POST", url, { target: macros([1000, 60, 120, 30]) });
  assert.deepEqual([above.status, above.exceeding], ["above", [{ position: 0, name: "Minced beef", kcal: 1176 }]]);
  await refused(400, "POST", url, { target, share: 0.5 });
  await refused(400, "POST", url, { share: 0 });
  assert.equal((await mcp("fit_meals", { target, day })).isError, true);
  assert.deepEqual(await entries(), []);
  assert.equal((await pool.query("SELECT 1 FROM nutrition.days WHERE user_id=$1", [user])).rowCount, 0);
  // More was eaten than planned.
  await ok("POST", "/nutrition/entries", { bookingId: randomUUID(), foodId: foods.rice, day, quantity: 1000 });
  const none = await ok("POST", url, { day });
  assert.deepEqual([none.status, none.target.kcal, none.target.carbs, none.items.map(item => item.quantity)], ["no_calories_left", 0, 0, [400, 200, 40, 45, 100]]);
  await pool.query("UPDATE nutrition.entries SET fat=NULL WHERE user_id=$1", [user]);
  assert.match(await refused(422, "POST", url, { day }), /unknown/);
  await reset();
});

test("logging saves exactly the given amounts once, all or none", async () => {
  await reset();
  const meal = await create("Log me");
  const url = `/nutrition/meals/${meal.id}/log`;
  const items = [400, 233, 40, 45, 0].map((quantity, position) => ({ position, quantity }));
  const request = { requestId: randomUUID(), day, time: "18:30", items };
  const first = await ok("POST", url, request);
  assert.deepEqual(first.entries.map(entry => [entry.name, entry.quantity, entry.unit]),
    [["Minced beef", 400, "g"], ["Rice, dry", 233, "g"], ["Honey", 40, "g"], ["Soy sauce", 45, "ml"]]);
  assert.equal(new Set(first.entries.map(entry => entry.bookingId)).size, 4);
  assert.ok(first.entries.every(entry => entry.consumedAt === "2026-01-05T17:30:00.000Z"));
  assert.equal(first.balance.count, 4);
  assert.equal(first.balance.remaining.kcal, Math.round((2400 - first.balance.totals.kcal) * 100) / 100);
  assert.deepEqual((await ok("POST", url, request)).entries, first.entries, "a retry returns the first result");
  assert.match(await refused(409, "POST", url, { ...request, items: [{ position: 0, quantity: 1 }] }), /different details/);
  assert.equal((await entries()).length, 4);

  // The last ingredient fails, so none is saved.
  await refused(400, "POST", url, { ...request, requestId: randomUUID(), items: [{ position: 0, quantity: 100 }, { position: 1, quantity: 0.001 }] });
  await refused(409, "POST", url, { ...request, requestId: randomUUID(), items: [{ position: 0, quantity: 100 }, { position: 9, quantity: 5 }] });
  assert.match(await refused(409, "POST", url, { ...request, requestId: randomUUID(), items: [{ position: 0, quantity: 100, foodId: foods.rice }] }), /changed/);
  await refused(400, "POST", url, { ...request, requestId: randomUUID(), items: [{ position: 0, quantity: 1 }, { position: 0, quantity: 1 }] });
  await refused(422, "POST", url, { ...request, requestId: randomUUID(), items: items.map(item => ({ ...item, quantity: 0 })) });
  assert.equal((await entries()).length, 4);

  // The entries are independent of the meal.
  const saved = await entries();
  const changed = await ok("PUT", "/nutrition/meals/" + meal.id, { name: "Other", revision: meal.revision, items: [fixed(foods.egg, 60)] });
  assert.equal((await send("DELETE", `/nutrition/meals/${meal.id}?revision=${changed.revision}`)).statusCode, 204);
  assert.deepEqual(await entries(), saved);
  assert.deepEqual((await ok("POST", url, request)).entries, first.entries, "also after the meal is gone");
  const nutrients = await tool("get_nutrients", { start: day, end: day });
  assert.equal(nutrients.entries.total, 4);
  await reset();
});

test("a meal logged for today without a time was eaten now", async () => {
  await reset();
  const meal = await create("Now", [fixed(foods.egg, 60)]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format();
  const log = (body) => ok("POST", `/nutrition/meals/${meal.id}/log`, { requestId: randomUUID(), items: [{ position: 0, quantity: 60 }], ...body });
  assert.ok((await log({ day: today })).entries[0].consumedAt);
  assert.equal((await log({ day })).entries[0].consumedAt, null);
  assert.equal((await log({ day: today, time: null })).entries[0].consumedAt, null);
  const viaMcp = await tool("log_meal", { requestId: randomUUID(), mealId: meal.id, items: [{ position: 0, quantity: 60 }] });
  assert.deepEqual([viaMcp.entries[0].day, viaMcp.entries[0].consumedAt], [today, null], "an omitted time stays unknown");
  await reset();
});

test("a food with another unit blocks fitting and logging until its amount is saved again", async () => {
  const milk = await food("Fixture milk", [64, 3.4, 4.8, 3.5]);
  const meal = await create("Milk", [fixed(milk, 200), flexible(foods.rice, 100, 50, 150, 5)]);
  await pool.query("UPDATE nutrition.foods SET unit='ml' WHERE user_id=$1 AND id=$2", [user, milk]);
  const { meals } = await ok("GET", "/nutrition/meals");
  const opened = meals.find(item => item.id === meal.id);
  assert.deepEqual([opened.totals, opened.items[0].unit, opened.items[0].foodUnit], [null, "g", "ml"]);
  assert.match(await refused(422, "POST", `/nutrition/meals/${meal.id}/fit`, { target: macros([500, 20, 60, 10]) }), /Fixture milk/);
  assert.match(await refused(422, "POST", `/nutrition/meals/${meal.id}/log`, { requestId: randomUUID(), day, items: [{ position: 1, quantity: 50 }] }), /Fixture milk/);
  const { results } = await tool("fit_meals", { query: "rice", target: macros([1500, 80, 200, 40]) });
  const last = results.at(-1);
  assert.ok(results.length > 1 && results[0].ok, "the other meals are still fitted");
  assert.deepEqual([last.ok, last.mealId, last.status], [false, meal.id, 422]);
  assert.match(last.error, /Fixture milk/);
  await ok("PUT", "/nutrition/meals/" + meal.id, { name: "Milk", revision: meal.revision, items: [fixed(milk, 200, "ml")] });
  assert.equal((await ok("POST", `/nutrition/meals/${meal.id}/fit`, { target: macros([128, 6, 10, 7]) })).status, "fits");
});

test("other accounts and missing permissions see and change nothing", async () => {
  const meal = await create("Private");
  const url = "/nutrition/meals/" + meal.id, target = macros([500, 20, 60, 10]);
  const log = { requestId: randomUUID(), day, items: [{ position: 0, quantity: 100 }] };
  assert.deepEqual((await ok("GET", "/nutrition/meals", undefined, foreign)).meals, []);
  await refused(404, "PUT", url, { name: "Mine", revision: meal.revision, items: [fixed(foods.foreign, 10)] }, foreign);
  await refused(404, "DELETE", `${url}?revision=${meal.revision}`, undefined, foreign);
  await refused(404, "POST", url + "/fit", { target }, foreign);
  await refused(404, "POST", url + "/log", log, foreign);
  await refused(404, "POST", "/nutrition/meals", { name: "Mine", items: [fixed(foods.beef, 10)] }, foreign);
  assert.deepEqual((await foreignMcp("get_meals", {})).structuredContent.items, []);
  assert.deepEqual((await foreignMcp("fit_meals", { mealIds: [meal.id], target })).structuredContent.results.map(item => [item.ok, item.status]), [[false, 404]]);
  assert.equal((await foreignMcp("log_meal", { ...log, mealId: meal.id })).isError, true);
  assert.deepEqual(await entries("meal-other"), []);
  assert.equal((await readOnly("get_meals", { mealIds: [meal.id] })).structuredContent.total, 1);
  for (const [name, args] of [["log_meal", { ...log, mealId: meal.id }], ["save_meal", { change: { action: "delete", mealId: meal.id, revision: meal.revision } }]]) {
    const result = await readOnly(name, args);
    assert.ok(result.isError || result.error, name);
  }
  assert.equal((await send("GET", "/nutrition/meals", undefined, without)).statusCode, 403);
  assert.equal((await app.inject({ url: "/nutrition/meals", headers: browser })).statusCode, 401);
});

test("an assistant saves logged food as a meal, fits it and logs the answer unchanged", async () => {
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
  const { results: [fit] } = await tool("fit_meals", { mealIds: [meal.id], day, share: 0.75 });
  const { entries: saved, balances } = await tool("log_meal", { requestId: randomUUID(), mealId: fit.mealId, day, items: fit.items });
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
  const { results: [fit] } = await invoke("fit_meals", { mealIds: [meal.id], day });
  const input = { requestId: randomUUID(), mealId: meal.id, day, items: fit.items };
  const { entries: saved } = await invoke("log_meal", input);
  assert.equal(saved.length, 5);
  assert.deepEqual((await tool("log_meal", input)).entries.map(entry => entry.id), saved.map(entry => entry.id), "both ways share the request ID");
  const { meal: renamed } = await invoke("save_meal", { change: { action: "update", mealId: meal.id, revision: meal.revision, name: "Inbox pan", items: pan() } });
  assert.equal((await tool("get_meals", { mealIds: [meal.id] })).items[0].notes, "Fixture notes", "an update without notes keeps them");
  const exported = (await ok("GET", "/account/export/nutrition")).data.meals.find(item => item.id === meal.id);
  assert.deepEqual([exported.name, exported.revision, exported.items.length], ["Inbox pan", renamed.revision, 5]);
});
