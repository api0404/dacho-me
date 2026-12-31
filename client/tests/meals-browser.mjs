import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL;
const shots = process.env.MEALS_SCREENSHOTS;
const browser = await chromium.launch();
const macros = (kcal, protein, carbs, fat) => ({ kcal, protein, carbs, fat });
const food = (id, name, values, more = {}) => ({ id, name, brand: "", category: "Fixture", unit: "g", macros: macros(...values), source: "Etikett", notes: "", favorite: false,
  typical: 100, suggested: 100, amountPerPiece: null, ...more });
const foods = [food("beef", "Minced beef", [294, 18, 0, 25]), food("rice", "Rice, dry", [360, 7, 80, 0.7]), food("honey", "Honey", [304, 0.3, 82, 0]),
  food("soy", "Soy sauce", [66, 6.3, 5.47, 0.88], { unit: "ml" }), food("egg", "Egg", [143, 12.6, 0.7, 9.5], { amountPerPiece: 60 }),
  food("bar", "Oat bar", [400, 10, 60, 13], { amountPerPiece: 17, snack: true }), food("juice", "Fixture juice", [45, 1, 10, 0], { unit: "ml", suggested: 200, snack: true })];
const byId = Object.fromEntries(foods.map(item => [item.id, item]));
const share = (items, key) => items.reduce((sum, item) => sum + item.macros[key] * item.quantity / 100, 0);
const sums = items => Object.fromEntries(["kcal", "protein", "carbs", "fat"].map(key => [key, share(items, key)]));
const present = (id, name, revision, items, notes = "", effort = "normal", macroType = null) => {
  const full = items.map((item, position) => ({ position, name: byId[item.foodId].name, brand: "", foodUnit: byId[item.foodId].unit, macros: byId[item.foodId].macros, amountPerPiece: byId[item.foodId].amountPerPiece,
    minimum: null, maximum: null, step: null, follows: null, ...item }));
  return { id, name, notes, effort, macroType, revision, items: full, totals: full.some(item => item.unit !== item.foodUnit) ? null : sums(full) };
};
const pan = () => present("pan", "Rice pan with a rather long name for a narrow phone", "m1", [
  { foodId: "beef", unit: "g", quantity: 400, mode: "fixed" }, { foodId: "rice", unit: "g", quantity: 200, mode: "flexible", minimum: 100, maximum: 300, step: 10 },
  { foodId: "honey", unit: "g", quantity: 40, mode: "flexible", minimum: 20, maximum: 60, step: 5 }, { foodId: "soy", unit: "ml", quantity: 45, mode: "follows", follows: 2 },
  { foodId: "egg", unit: "g", quantity: 100, mode: "flexible", minimum: 0, maximum: 200, step: 50 }], "Fry the beef first.", "quick", "fat");
const broken = () => present("broken", "Changed unit", "m1", [{ foodId: "soy", unit: "g", quantity: 20, mode: "fixed" }]);
const planItem = (foodId, quantity, more = {}) => ({ foodId, name: byId[foodId].name, unit: byId[foodId].unit, macros: byId[foodId].macros, amountPerPiece: byId[foodId].amountPerPiece,
  quantity, savedQuantity: quantity, range: null, follows: null, snack: false, mealId: "pan", locked: false, ...more });
const planned = (mealId, name, items, misses = []) => ({ meals: [{ mealId, name, effort: "normal" }], name, good: !misses.length, misses, items, totals: sums(items), difference: macros(0, 0, 0, 0) });
const panPlan = () => planned("pan", pan().name, [planItem("beef", 400, { locked: true }), planItem("rice", 210, { savedQuantity: 200, range: { minimum: 160, maximum: 240, step: 10 } }),
  planItem("honey", 40, { range: { minimum: 30, maximum: 50, step: 5 } }), planItem("soy", 45, { follows: 2 }), planItem("egg", 120, { range: { minimum: 60, maximum: 180, step: 60 } }),
  planItem("bar", 51, { snack: true, range: { minimum: 34, maximum: 68, step: 17 } })]);
const eggPlan = () => planned("eggs", "Eggs with honey", [planItem("egg", 180, { range: { minimum: 120, maximum: 240, step: 60 } }), planItem("honey", 20)], ["2,000 kcal short", "130 g protein short"]);
const bowl = () => present("bowl", "Honey eggs", "m1", [{ foodId: "egg", unit: "g", quantity: 180, mode: "flexible", minimum: 60, maximum: 300, step: 60 }, { foodId: "honey", unit: "g", quantity: 20, mode: "fixed" }]);
const pairPlan = () => ({ ...planned("pan", `${pan().name} + Honey eggs`, [...panPlan().items.slice(0, 3), planItem("egg", 240, { mealId: "bowl", savedQuantity: 180, range: { minimum: 120, maximum: 240, step: 60 } }),
  planItem("honey", 20, { mealId: "bowl", locked: true }), planItem("juice", 300, { mealId: null, snack: true, range: { minimum: 200, maximum: 500, step: 50 } })]),
  meals: [{ mealId: "pan", name: pan().name, effort: "quick" }, { mealId: "bowl", name: "Honey eggs", effort: "normal" }] });
const entry = (id, foodId, quantity, more = {}) => ({ id, foodId, name: byId[foodId]?.name ?? "Snack from a stand", quantity, unit: byId[foodId]?.unit ?? "g", revision: "e1", notes: "", source: "Manuell",
  quantityStatus: "Genau", consumedAt: null, loggedQuantity: null, macros: byId[foodId] ? Object.fromEntries(Object.entries(byId[foodId].macros).map(([key, value]) => [key, value * quantity / 100])) : macros(200, 5, 20, 10), ...more });
const goals = macros(2600, 160, 308, 81);

async function open(width, hash, { meals = [], entries = [], plans } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "en-GB", serviceWorkers: "block" });
  const state = { meals, entries, errors: [], writes: [], suggests: [], adjusts: [], dialogs: [], accept: true, failLog: false };
  page.on("pageerror", error => state.errors.push(error.message));
  page.on("dialog", dialog => { state.dialogs.push(dialog.message()); void (state.accept ? dialog.accept() : dialog.dismiss()); });
  await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "user", role: "user", name: "Tester" } } }));
  await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { nutrition: true } } }));
  await page.route("**/api/nutrition/**", route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const [, , , endpoint, id, action] = url.pathname.split("/");
    const body = request.postDataJSON?.() ?? null;
    if (endpoint === "plans" && id === "suggest") {
      state.suggests.push(body);
      const suggested = state.meals.length ? (plans ?? [panPlan(), eggPlan()]).filter(plan => !plan.items.some(item => body.excludeFoodIds?.includes(item.foodId))) : [];
      const left = body.target ?? Math.max(0, 2600 - share(state.entries.map(item => ({ macros: item.macros, quantity: 100 })), "kcal") - (body.plannedKcal ?? 0)) / (body.mealsLeft ?? 1);
      return route.fulfill({ json: { day: body.day, mealsLeft: body.mealsLeft ?? 1, target: { ...goals, kcal: left }, plans: left > 0 ? suggested : [], ...(left <= 0 && { note: "No calories are left for this day." }), skipped: body.excludeFoodIds ? [{ mealId: "x", name: "X", reason: "Contains it." }] : [] } });
    }
    if (endpoint === "plans" && id === "adjust") {
      state.adjusts.push(body);
      return route.fulfill({ json: { target: goals, items: body.items.map(item => ({ ...item, ...planItem(item.foodId, item.locked ? item.quantity : item.range ? item.range.maximum : item.quantity), savedQuantity: item.savedQuantity, range: item.range, follows: item.follows, snack: item.snack, mealId: item.mealId, locked: item.locked })) } });
    }
    if (method !== "GET") state.writes.push([method, endpoint, id, action, body, url.searchParams.get("revision")]);
    if (endpoint === "plans") {
      if (state.failLog) { state.failLog = false; return route.abort(); }
      const entries = body.items.filter(item => item.quantity).map((item, index) => entry("logged-" + index, item.foodId, item.quantity,
        { mealId: item.mealId, mealName: state.meals.find(meal => meal.id === item.mealId)?.name ?? null, createdAt: "2026-01-05T12:00:00.000Z", ...(item.pieces && { loggedQuantity: { value: item.pieces, unit: "piece" }, quantityStatus: "Geschätzt" }) }));
      state.entries = [...state.entries, ...entries];
      return route.fulfill({ json: { entries, balance: {} } });
    }
    if (endpoint === "meals" && method === "GET") return route.fulfill({ json: { meals: state.meals } });
    if (endpoint === "meals" && method === "DELETE") { state.meals = state.meals.filter(item => item.id !== id); return route.fulfill({ status: 204 }); }
    if (endpoint === "meals") {
      const meal = present(id ?? "created", body.name, "m2", body.items, body.notes, body.effort);
      state.meals = [meal, ...state.meals.filter(item => item.id !== meal.id)];
      return route.fulfill({ json: meal });
    }
    if (endpoint === "entries" && method === "DELETE") { state.entries = state.entries.filter(item => item.id !== id); return route.fulfill({ status: 204 }); }
    if (endpoint === "day") {
      const totals = Object.fromEntries(Object.keys(goals).map(key => [key, state.entries.length ? state.entries.reduce((sum, item) => sum + item.macros[key], 0) : null]));
      return route.fulfill({ json: { day: url.searchParams.get("date"), count: state.entries.length, totals, targets: goals, completeness: "", confidence: "", partial: false, entries: state.entries } });
    }
    return route.fulfill({ json: endpoint === "goals" ? goals : endpoint === "foods" ? { foods } : {} });
  });
  await page.goto(base + "/nutrition#" + hash);
  const sheet = page.locator("dialog[open]").last();
  return { page, state, sheet,
    amount: name => sheet.getByRole("spinbutton", { name: new RegExp("^Amount of " + name) }),
    cell: (row, column) => sheet.getByRole("row", { name: new RegExp("^" + row) }).getByRole("cell").nth(column),
    fits: async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "the page does not scroll sideways");
      if (await page.locator("dialog[open]").count()) assert.equal(await sheet.evaluate(element => element.scrollWidth <= element.clientWidth), true, "the sheet does not scroll sideways");
    },
    shot: async name => { if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png` }); } };
}

async function planFlow(width) {
  const { page, state, sheet, amount, cell, fits, shot } = await open(width, "today", { meals: [pan(), broken()], entries: [entry("e1", "egg", 100)] });
  const card = page.getByRole("region", { name: "What should I eat?" });
  const plan = name => card.getByRole("button", { name });
  await plan(/^Rice pan/).waitFor();
  assert.match(await plan(/^Rice pan/).innerText(), /\+ Oat bar 3 pieces · 51 g/);
  assert.match(await plan(/^Eggs with honey/).innerText(), /2,000 kcal short · 130 g protein short/);
  const [above, below] = await Promise.all([card.boundingBox(), page.getByRole("region", { name: "Quick add" }).boundingBox()]);
  assert.ok(above.y + above.height <= below.y && Math.abs(above.x - below.x) < 2, "the card is above Quick add");
  assert.deepEqual(state.suggests.map(({ day: _day, ...body }) => body), [{ mealsLeft: 1 }]);
  await fits(); await shot("today");

  // Options change the target and are said in words when they are closed.
  await card.getByRole("button", { name: "Options" }).click();
  await card.getByLabel("Meals still to come").selectOption("2");
  await card.getByLabel("Planned for later (kcal)").fill("400");
  await card.getByLabel("Effort").selectOption("quick");
  await fits(); await shot("options");
  await card.getByRole("button", { name: "Options" }).click();
  await card.getByText("For 1,029 kcal · 2 meals to come · 400 kcal planned later · Quick only").waitFor();
  assert.deepEqual((({ day: _day, ...body }) => body)(state.suggests.at(-1)), { mealsLeft: 2, plannedKcal: 400, effort: "quick" });
  await card.getByRole("button", { name: "Options" }).click();
  await card.getByLabel("Own target (kcal)").fill("700");
  assert.equal(await card.getByLabel("Meals still to come").isDisabled(), true);
  await card.getByText("For 700 kcal · Own target").waitFor();
  assert.deepEqual((({ day: _day, ...body }) => body)(state.suggests.at(-1)), { target: 700, effort: "quick" });
  await card.getByLabel("Own target (kcal)").fill("");
  await card.getByLabel("Meals still to come").selectOption("1");
  await card.getByLabel("Planned for later (kcal)").fill("");
  await card.getByLabel("Effort").selectOption("");
  await card.getByText(/^For /).waitFor({ state: "detached" });
  await card.getByRole("button", { name: "Options" }).click();

  // Amounts set by hand are locked and the others are fitted around them.
  await plan(/^Rice pan/).click();
  const lock = name => sheet.getByRole("button", { name: "Keep the amount of " + name });
  await lock("Rice, dry").waitFor();
  assert.deepEqual(await Promise.all(["Minced beef", "Rice, dry"].map(name => lock(name).getAttribute("aria-pressed"))), ["true", "false"]);
  assert.match(await sheet.getByRole("listitem").filter({ hasText: "Rice, dry" }).innerText(), /saved 200 g/);
  assert.match(await sheet.getByRole("listitem").filter({ hasText: "Oat bar" }).innerText(), /Snack · 3 pieces · 51 g/);
  assert.equal(await sheet.getByRole("button", { name: "Update meal" }).count(), 0);
  await fits(); await shot("plan");
  const kcal = async () => Number((await cell("Calories", 0).innerText()).replace(",", ""));
  const before = await kcal();
  await amount("Rice").fill("110");
  assert.equal(before - await kcal(), 360);
  assert.equal(await lock("Rice, dry").getAttribute("aria-pressed"), "true");
  await amount("Honey").fill("20");
  assert.equal(await amount("Soy sauce").inputValue(), "23", "what scales with it follows");
  assert.equal(await amount("Egg").getAttribute("aria-label"), "Amount of Egg (pieces)");
  await amount("Egg").fill("1");
  assert.match(await sheet.getByRole("listitem").filter({ hasText: "Egg" }).innerText(), /1 piece · 60 g/);
  await sheet.getByRole("button", { name: "Enter Egg in g" }).click();
  assert.equal(await amount("Egg").inputValue(), "60");
  await sheet.getByRole("button", { name: "Adjust the rest" }).click();
  await amount("Oat bar").and(page.locator("[aria-valuenow='4']")).waitFor();
  assert.equal(await amount("Rice").inputValue(), "110");
  assert.deepEqual(state.adjusts[0].items.map(item => [item.foodId, item.quantity, item.locked]), [["beef", 400, true], ["rice", 110, true], ["honey", 20, true], ["soy", 23, false], ["egg", 60, true], ["bar", 51, false]]);
  assert.equal(state.adjusts[0].mealsLeft, 1);

  // Foods can be swapped, added and removed for this time.
  await sheet.getByRole("button", { name: "More for Honey" }).click();
  await shot("menu");
  await sheet.getByRole("button", { name: "Swap" }).click();
  await sheet.getByLabel("Instead of Honey").fill("juice");
  await sheet.getByRole("button", { name: "Fixture juice" }).click();
  assert.equal(await amount("Fixture juice").inputValue(), "200");
  await sheet.getByRole("button", { name: "More for Soy sauce" }).click();
  await sheet.getByRole("button", { name: "Remove", exact: true }).click();
  await sheet.getByLabel("Add a food").fill("hon");
  await sheet.getByRole("button", { name: "Honey", exact: true }).click();
  await amount("Honey").fill("");
  assert.equal(await sheet.getByRole("button", { name: "Log meal" }).isDisabled(), true, "an empty amount cannot be logged");
  await amount("Honey").fill("15");
  assert.match(await sheet.getByRole("listitem").filter({ hasText: "Honey" }).innerText(), /saved 40 g/);
  assert.doesNotMatch(await sheet.getByRole("listitem").filter({ hasText: "Fixture juice" }).innerText(), /saved/, "it is not part of the meal");
  await fits(); await shot("changed");
  assert.deepEqual(state.writes, [], "nothing is saved until it is logged");

  // The variant opens in the editor, without the snack.
  await sheet.getByRole("button", { name: "Save as variant" }).click();
  await sheet.getByRole("heading", { name: "Save as variant" }).waitFor();
  assert.match(await sheet.getByLabel("Name").inputValue(), /\(variant\)$/);
  assert.equal(await sheet.getByRole("button", { name: "Delete" }).count(), 0);
  await fits();
  await sheet.getByLabel("Name").fill("Juicy pan");
  await sheet.getByRole("button", { name: "Save meal" }).click();
  await sheet.getByRole("heading", { name: "Juicy pan" }).waitFor();
  const variant = state.writes[0];
  assert.deepEqual([variant[0], variant[2], variant[4].items.map(item => item.foodId)], ["POST", undefined, ["beef", "rice", "juice", "egg", "honey"]]);

  // A lost answer is retried with the same request ID.
  state.failLog = true;
  await sheet.getByRole("button", { name: "Log meal" }).click();
  await sheet.getByText(/Trying again will not log it twice/).waitFor();
  await sheet.getByRole("button", { name: "Log meal" }).click();
  await page.getByText(/^Logged Juicy pan/).waitFor();
  await sheet.waitFor({ state: "hidden" });
  const logs = state.writes.filter(write => write[1] === "plans").map(write => write[4]);
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[0], logs[1]);
  assert.deepEqual([[...new Set(logs[0].items.map(item => item.mealId))], logs[0].items.map(item => [item.foodId, item.unit, item.quantity, item.pieces])],
    [["created"], [["beef", "g", 400, null], ["rice", "g", 110, null], ["juice", "ml", 200, null], ["egg", "g", 60, 1], ["bar", "g", 68, 4], ["honey", "g", 15, null]]]);
  const log = page.getByRole("region", { name: "Logged food entries" });
  await log.locator(".nutrition-meal").waitFor();
  assert.match(await log.locator(".nutrition-meal").innerText(), /Juicy pan\s+[\d,]+ kcal/);
  assert.equal(await log.locator(".is-in-meal").count(), 6);
  await log.locator(".nutrition-meal").scrollIntoViewIfNeeded();
  await fits(); await shot("logged");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByText(/^Removed Juicy pan/).waitFor();
  assert.deepEqual(state.entries.map(item => item.id), ["e1"], "only the entries of the meal are removed");
  assert.deepEqual(state.errors, []);
  await page.close();
}

/** Two meals in one plan: each has its own heading, menu and entries. */
async function pairFlow(width) {
  const { page, state, sheet, amount, fits, shot } = await open(width, "today", { meals: [pan(), bowl()], plans: [pairPlan(), eggPlan()] });
  const card = page.getByRole("region", { name: "What should I eat?" });
  await card.getByRole("button", { name: /^Rice pan.*\+ Honey eggs/ }).waitFor();
  const title = card.getByText(/\+ Honey eggs$/);
  assert.equal(await title.evaluate(element => element.scrollWidth <= element.clientWidth), true, "both meals can be read");
  await fits(); await shot("pair-today");
  await card.getByRole("button", { name: /^Rice pan.*\+ Honey eggs/ }).click();
  const eggs = sheet.getByRole("group", { name: "Honey eggs" });
  await eggs.waitFor();
  assert.deepEqual(await sheet.getByRole("heading", { level: 3 }).allInnerTexts(), [pan().name, "Honey eggs", "Snacks"]);
  assert.deepEqual([await eggs.getByRole("listitem").count(), await sheet.getByRole("group", { name: "Snacks" }).getByRole("listitem").count()], [2, 1]);
  assert.equal(await sheet.getByRole("button", { name: "More for Honey eggs" }).count(), 0);
  await fits(); await shot("pair-plan");
  await eggs.getByRole("spinbutton", { name: /^Amount of Honey/ }).fill("30");
  assert.equal(await sheet.getByRole("spinbutton", { name: /^Amount of Honey/ }).first().inputValue(), "40", "the honey of the other meal stays");
  assert.equal(await sheet.getByRole("button", { name: "Update meal", exact: true }).count(), 0, "each meal has its own menu");
  await sheet.getByRole("button", { name: "More for Honey eggs" }).click();
  await sheet.getByRole("button", { name: "Save as variant" }).click();
  await sheet.getByRole("heading", { name: "Save as variant" }).waitFor();
  await sheet.getByRole("button", { name: "Save meal" }).click();
  await sheet.getByRole("heading", { name: "Honey eggs (variant)", level: 3 }).waitFor();
  assert.deepEqual(state.writes[0][4].items.map(item => [item.foodId, item.quantity]), [["egg", 240], ["honey", 30]], "only the foods of that meal");
  await sheet.getByLabel("Add a food").fill("oat");
  await sheet.getByRole("button", { name: "Oat bar", exact: true }).click();
  await amount("Oat bar").waitFor();
  await sheet.getByRole("group", { name: "With both" }).waitFor();
  await fits(); await shot("pair-changed");
  await sheet.getByRole("button", { name: "Adjust the rest" }).click();
  await amount("Fixture juice").and(page.locator("[aria-valuenow='500']")).waitFor();
  await sheet.getByRole("button", { name: "Log meal" }).click();
  await sheet.waitFor({ state: "hidden" });
  const { items } = state.writes.at(-1)[4];
  assert.deepEqual(items.map(item => [item.foodId, item.mealId]), [["beef", "pan"], ["rice", "pan"], ["honey", "pan"], ["egg", "created"], ["honey", "created"], ["juice", null], ["bar", null]]);
  const log = page.getByRole("region", { name: "Logged food entries" });
  await log.locator(".nutrition-meal").nth(1).waitFor();
  assert.equal(await log.locator(".nutrition-meal").count(), 2, "every meal groups its own entries");
  await log.locator(".nutrition-meal").first().scrollIntoViewIfNeeded();
  await fits(); await shot("pair-logged");

  // Nothing is left of the day, so there is nothing to suggest.
  state.entries = [entry("e1", "beef", 1200)];
  await page.reload();
  await card.getByText("No calories are left for this day.").waitFor();
  assert.equal(await card.getByRole("listitem").count(), 0);
  await fits(); await shot("no-calories");
  assert.deepEqual(state.errors, []);
  await page.close();
}

/** The portion of a snack: the default is shown until a limit is entered. */
async function portionFlow(width) {
  const { page, state, fits, shot } = await open(width, "foods");
  await page.getByRole("button", { name: /Add food|New food/ }).first().click();
  const form = page.locator("form.food-edit");
  await form.waitFor();
  const least = form.getByLabel(/^At least/), most = form.getByLabel(/^At most/);
  assert.equal(await least.count(), 0);
  await form.getByLabel("Name").fill("Fixture wafer");
  for (const [name, value] of [["Calories", "500"], ["Protein", "6"], ["Carbs", "60"], ["Fat", "26"]]) await form.getByLabel(new RegExp("^" + name)).fill(value);
  await form.getByLabel(/^Snack/).check();
  const shown = () => Promise.all([least, most].map(field => field.getAttribute("placeholder")));
  assert.deepEqual(await shown(), ["20", "50"]);
  await form.getByLabel(/^One piece/).fill("20");
  assert.deepEqual(await shown(), ["20", "40"], "whole pieces");
  await most.fill("60");
  await most.scrollIntoViewIfNeeded();
  await fits(); await shot("portion");
  await form.getByRole("button", { name: "Save food" }).click();
  await form.waitFor({ state: "detached" });
  const body = state.writes[0][4];
  assert.deepEqual([body.snack, body.snackMinimum, body.snackMaximum], [true, null, 60]);
  assert.deepEqual(state.errors, []);
  await page.close();
}

async function excludeFlow(width) {
  const { page, state, sheet, amount, fits, shot } = await open(width, "today", { meals: [pan(), broken()] });
  const card = page.getByRole("region", { name: "What should I eat?" });
  await card.getByRole("button", { name: /^Rice pan/ }).click();
  await sheet.getByRole("button", { name: "More for Rice, dry" }).click();
  await sheet.getByRole("button", { name: "Don’t have it" }).click();
  await sheet.waitFor({ state: "hidden" });
  await card.getByText("Not available today: Rice, dry").waitFor();
  await card.getByRole("button", { name: /^Rice pan/ }).waitFor({ state: "detached" });
  assert.deepEqual(state.suggests.at(-1).excludeFoodIds, ["rice"]);
  await fits(); await shot("excluded");
  await page.reload();
  await card.getByText("Not available today: Rice, dry").waitFor();
  assert.deepEqual(state.suggests.at(-1).excludeFoodIds, ["rice"], "it stays for today");
  await card.getByRole("button", { name: "Reset" }).click();
  await card.getByRole("button", { name: /^Rice pan/ }).waitFor();

  // Quick add finds the meal and opens it with its saved amounts.
  const quick = page.getByRole("region", { name: "Quick add" });
  await quick.getByLabel("Search foods to add").fill("rice");
  await fits(); await shot("search");
  await quick.getByRole("button", { name: /^Rice pan.*Meal · 2,190 kcal/s }).click();
  assert.equal(await amount("Rice").inputValue(), "200");
  assert.equal(await sheet.getByRole("columnheader", { name: "Target" }).count(), 0);
  await amount("Rice").fill("250");
  await sheet.getByRole("button", { name: "Update meal" }).click();
  await sheet.getByRole("heading", { name: "Update meal" }).waitFor();
  assert.equal(await amount("Rice").inputValue(), "250");
  assert.equal(await sheet.getByLabel("Effort").inputValue(), "quick");
  await sheet.getByRole("button", { name: "Save meal" }).click();
  await page.getByText(/^Saved Rice pan/).waitFor();
  assert.deepEqual([state.writes[0][0], state.writes[0][2], state.writes[0][4].revision], ["PUT", "pan", "m1"]);
  await sheet.getByRole("button", { name: "Close" }).click();
  await page.goto(base + "/nutrition?date=2026-01-05#today");
  await page.getByRole("region", { name: "Quick add" }).waitFor();
  assert.equal(await card.count(), 0, "a past day gets no suggestions");
  assert.deepEqual(state.errors, []);
  await page.close();
}

async function editorFlow(width) {
  const { page, state, sheet, amount, fits, shot } = await open(width, "meals", { meals: [pan(), broken()] });
  const row = page.getByRole("button", { name: /^Edit Rice pan/ });
  await row.waitFor();
  assert.match(await row.innerText(), /2,190 kcal · P 101\.6 · C 196 · F 111\.3\s+Quick · High fat/);
  assert.match(await page.getByRole("button", { name: /^Edit Changed unit/ }).innerText(), /Soy sauce is now measured in ml instead of g/);
  const tab = page.getByRole("navigation", { name: "Nutrition", exact: true }).getByRole("link", { name: "Meals" });
  assert.equal(await tab.getAttribute("aria-current"), "location");
  const place = await tab.boundingBox();
  assert.ok(place.x >= 0 && place.x + place.width <= width, "the open tab is in view");
  await fits(); await shot("list");
  await page.getByRole("combobox", { name: "Effort" }).selectOption("elaborate");
  await page.getByText("No meals match these filters.").waitFor();
  await page.getByRole("combobox", { name: "Effort" }).selectOption("quick");
  await page.getByRole("combobox", { name: "Macros" }).selectOption("fat");
  assert.equal(await page.getByRole("button", { name: /^Edit Changed unit/ }).count(), 0);
  await page.getByRole("combobox", { name: "Effort" }).selectOption("");
  await page.getByRole("combobox", { name: "Macros" }).selectOption("");
  await row.click();
  await sheet.getByRole("heading", { name: "Edit meal" }).waitFor();
  assert.equal(await sheet.getByLabel("Rule for Soy sauce").inputValue(), "follows");
  await fits(); await shot("editor");

  // Unsaved changes survive every way out until the person agrees.
  state.accept = false;
  await sheet.getByLabel("Name").fill("Beef and rice");
  for (const leave of [() => page.keyboard.press("Escape"), () => page.keyboard.press("Escape"), () => sheet.getByRole("button", { name: "Close" }).click(),
    () => sheet.getByRole("button", { name: "Cancel" }).click(), () => page.goBack()]) {
    const asked = state.dialogs.length;
    await leave();
    await page.waitForTimeout(80);
    assert.equal(await sheet.getByLabel("Name").inputValue(), "Beef and rice");
    assert.ok(state.dialogs.length > asked, "asks before discarding");
  }
  assert.match(state.dialogs[0], /Discard the unsaved changes/);

  await sheet.getByRole("button", { name: "Remove Honey" }).click();
  assert.equal(await sheet.getByLabel("Rule for Soy sauce").inputValue(), "fixed", "nothing left to scale with");
  await sheet.getByLabel("Rule for Soy sauce").selectOption("follows");
  await sheet.getByLabel("Soy sauce scales with").selectOption({ label: "Egg" });
  await sheet.getByLabel("Add an ingredient").fill("hon");
  await sheet.getByRole("button", { name: "Honey", exact: true }).click();
  await amount("Honey").fill("30");
  assert.equal(await sheet.getByLabel("Maximum of Honey (g)").inputValue(), "45", "untouched limits follow the amount");
  await sheet.getByLabel("Minimum of Rice, dry (g)").fill("250");
  await sheet.getByRole("button", { name: "Save meal" }).click();
  await sheet.getByRole("alert").getByText(/Rice, dry must lie between/).waitFor();
  assert.deepEqual(state.writes, []);
  await sheet.getByLabel("Minimum of Rice, dry (g)").fill("150");
  const asked = state.dialogs.length;
  await sheet.getByRole("button", { name: "Save meal" }).click();
  await page.getByRole("button", { name: /^Edit Beef and rice/ }).waitFor();
  assert.equal(state.dialogs.length, asked, "saving does not ask");
  const [method, , id, , body] = state.writes[0];
  assert.deepEqual([method, id, body.revision, body.name, body.notes], ["PUT", "pan", "m1", "Beef and rice", "Fry the beef first."]);
  assert.deepEqual(body.items.map(item => [item.foodId, item.mode, item.minimum ?? item.follows ?? null]), [["beef", "fixed", null], ["rice", "flexible", 150], ["soy", "follows", 3], ["egg", "flexible", 0], ["honey", "flexible", 15]]);
  assert.equal(body.effort, "quick");
  state.accept = true;
  await page.getByRole("button", { name: /^Edit Beef and rice/ }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Delete" }).click();
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  assert.match(state.dialogs.at(-1), /Delete Beef and rice\? Logged food stays/);
  assert.equal(await page.getByRole("button", { name: /^Edit Beef and rice/ }).count(), 0);

  // A changed unit needs its amount again.
  await page.getByRole("button", { name: /^Edit Changed unit/ }).click();
  await sheet.getByText("This food is now measured in ml. Enter its amount again.").waitFor();
  assert.equal(await amount("Soy sauce").inputValue(), "");
  assert.deepEqual(state.errors, []);
  await page.close();
}

async function todayFlow(width) {
  const { page, state, sheet, fits, shot } = await open(width, "meals");
  await page.getByText("Save foods you eat together").waitFor();
  await shot("empty");
  await page.getByRole("link", { name: "Open today’s log" }).click();
  await page.getByText("Foods you add will appear here.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Save as meal" }).count(), 0);
  state.entries = [entry("a", "rice", 100), entry("b", "egg", 120, { loggedQuantity: { value: 2, unit: "piece" } }), entry("c", null, 50), entry("d", "beef", 300)];
  await page.reload();
  await page.getByRole("button", { name: "Save as meal" }).click();
  const box = name => sheet.getByRole("checkbox", { name });
  assert.equal(await box(/Snack from a stand/).isDisabled(), true);
  await sheet.getByText("50 g · No food profile").waitFor();
  assert.equal(await sheet.getByRole("button", { name: "Continue" }).isDisabled(), true);
  await box(/^Rice/).check();
  await box(/^Egg/).check();
  await fits(); await shot("selection");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await sheet.getByLabel("Name").fill("From today");
  assert.deepEqual(await Promise.all(["Minimum", "Maximum", "Steps"].map(label => sheet.getByLabel(`${label} of Egg (g)`).inputValue())), ["60", "180", "60"]);
  await fits();
  await sheet.getByRole("button", { name: "Save meal" }).click();
  await page.getByText("Saved From today.").waitFor();
  assert.deepEqual(state.writes[0][4].items.map(item => [item.foodId, item.quantity, item.mode]), [["rice", 100, "flexible"], ["egg", 120, "flexible"]]);
  assert.equal(state.dialogs.length, 0);
  await page.getByRole("button", { name: "Open Meals" }).click();
  await page.getByRole("button", { name: /^Edit From today/ }).waitFor();
  assert.deepEqual(state.errors, []);
  await page.close();
}

try {
  for (const width of [320, 390, 800, 1280]) {
    await Promise.all([planFlow(width), editorFlow(width)]);
    await Promise.all([excludeFlow(width), todayFlow(width)]);
    await Promise.all([pairFlow(width), portionFlow(width)]);
  }
} finally { await browser.close(); }
