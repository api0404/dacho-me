import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL;
const shots = process.env.MEALS_SCREENSHOTS;
const browser = await chromium.launch();
const macros = (kcal, protein, carbs, fat) => ({ kcal, protein, carbs, fat });
const food = (id, name, values, more = {}) => ({ id, name, brand: "", category: "Fixture", unit: "g", macros: macros(...values), source: "Etikett", notes: "", favorite: false,
  typical: 100, suggested: 100, amountPerPiece: null, ...more });
const foods = [food("beef", "Minced beef", [294, 18, 0, 25]), food("rice", "Rice, dry", [360, 7, 80, 0.7]), food("honey", "Honey", [304, 0.3, 82, 0]),
  food("soy", "Soy sauce", [66, 6.3, 5.47, 0.88], { unit: "ml" }), food("egg", "Egg", [143, 12.6, 0.7, 9.5], { amountPerPiece: 60 })];
const byId = Object.fromEntries(foods.map(item => [item.id, item]));
const present = (id, name, revision, items, notes = "") => {
  const full = items.map((item, position) => ({ position, name: byId[item.foodId].name, brand: "", foodUnit: byId[item.foodId].unit, macros: byId[item.foodId].macros,
    minimum: null, maximum: null, step: null, follows: null, ...item }));
  return { id, name, notes, revision, items: full, totals: full.some(item => item.unit !== item.foodUnit) ? null
    : Object.fromEntries(["kcal", "protein", "carbs", "fat"].map(key => [key, full.reduce((sum, item) => sum + item.macros[key] * item.quantity / 100, 0)])) };
};
const pan = () => present("pan", "Rice pan with a rather long name for a narrow phone", "m1", [
  { foodId: "beef", unit: "g", quantity: 400, mode: "fixed" }, { foodId: "rice", unit: "g", quantity: 200, mode: "flexible", minimum: 100, maximum: 300, step: 10 },
  { foodId: "honey", unit: "g", quantity: 40, mode: "flexible", minimum: 20, maximum: 60, step: 5 }, { foodId: "soy", unit: "ml", quantity: 45, mode: "follows", follows: 2 },
  { foodId: "egg", unit: "g", quantity: 100, mode: "flexible", minimum: 0, maximum: 200, step: 50 }], "Fry the beef first.");
const broken = () => present("broken", "Changed unit", "m1", [{ foodId: "soy", unit: "g", quantity: 20, mode: "fixed" }]);
const entry = (id, foodId, quantity, more = {}) => ({ id, foodId, name: byId[foodId]?.name ?? "Snack from a stand", quantity, unit: byId[foodId]?.unit ?? "g", revision: "e1", notes: "", source: "Manuell",
  quantityStatus: "Genau", consumedAt: null, loggedQuantity: null, macros: byId[foodId] ? Object.fromEntries(Object.entries(byId[foodId].macros).map(([key, value]) => [key, value * quantity / 100])) : macros(200, 5, 20, 10), ...more });
const goals = macros(2600, 160, 308, 81);

async function open(width, hash, { meals = [], entries = [] } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "en-GB", serviceWorkers: "block" });
  const state = { meals, entries, errors: [], writes: [], fits: [], dialogs: [], accept: true, failLog: false };
  page.on("pageerror", error => state.errors.push(error.message));
  page.on("dialog", dialog => { state.dialogs.push(dialog.message()); void (state.accept ? dialog.accept() : dialog.dismiss()); });
  await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "user", role: "user", name: "Tester" } } }));
  await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { nutrition: true } } }));
  await page.route("**/api/nutrition/**", route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const [, , , endpoint, id, action] = url.pathname.split("/");
    const body = request.postDataJSON?.() ?? null;
    if (action === "fit") {
      state.fits.push(body);
      const left = 2600 - state.entries.reduce((sum, item) => sum + item.macros.kcal, 0);
      const target = macros(Math.max(0, left * body.share), 160, 308, 81);
      const amounts = body.share === 1 ? [400, 290, 60, 68, 50] : body.share === 0.25 ? [400, 100, 20, 23, 0] : [400, 110, 20, 23, 0];
      return route.fulfill({ json: { day: body.day, target, status: "fits", items: amounts.map((quantity, position) => ({ position, quantity })) } });
    }
    if (method !== "GET") state.writes.push([method, endpoint, id, action, body, url.searchParams.get("revision")]);
    if (action === "log") {
      if (state.failLog) { state.failLog = false; return route.abort(); }
      const meal = state.meals.find(item => item.id === id);
      const entries = body.items.filter(item => item.quantity).map(item => entry("logged-" + item.position, meal.items[item.position].foodId, item.quantity));
      state.entries = [...state.entries, ...entries];
      return route.fulfill({ json: { entries, balance: {} } });
    }
    if (endpoint === "meals" && method === "GET") return route.fulfill({ json: { meals: state.meals } });
    if (endpoint === "meals" && method === "DELETE") { state.meals = state.meals.filter(item => item.id !== id); return route.fulfill({ status: 204 }); }
    if (endpoint === "meals") {
      const meal = present(id ?? "created", body.name, "m2", body.items, body.notes);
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

async function mealFlow(width) {
  const { page, state, sheet, amount, cell, fits, shot } = await open(width, "meals", { meals: [pan(), broken()], entries: [entry("e1", "egg", 100)] });
  const row = page.getByRole("button", { name: /^Rice pan/ });
  await row.waitFor();
  assert.match(await row.innerText(), /2,190 kcal · P 101\.6 · C 196 · F 111\.3/);
  assert.match(await page.getByRole("button", { name: /^Changed unit/ }).innerText(), /Soy sauce is now measured in ml instead of g/);
  const tab = page.getByRole("navigation", { name: "Nutrition", exact: true }).getByRole("link", { name: "Meals" });
  assert.equal(await tab.getAttribute("aria-current"), "location");
  const box = await tab.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= width, "the open tab is in view");
  await fits(); await shot("list");

  // Fitted to all that is left, with the saved amount beside a changed one.
  await row.click();
  await sheet.getByLabel("Target calories").waitFor();
  assert.equal(await sheet.getByLabel("Target calories").innerText(), "2,457 kcal");
  assert.equal(await amount("Rice").inputValue(), "290");
  assert.match(await sheet.getByRole("listitem").filter({ hasText: "Rice, dry" }).innerText(), /Saved: 200 g/);
  assert.doesNotMatch(await sheet.getByRole("listitem").filter({ hasText: "Minced beef" }).innerText(), /Saved/);
  assert.equal(await sheet.getByRole("button", { name: "Fit again" }).count(), 0);
  await fits(); await shot("fit");

  // A changed amount updates the totals at once, moves what scales with it and stays.
  const kcal = async () => Number((await cell("Calories", 0).innerText()).replace(",", ""));
  const before = await kcal();
  await amount("Rice").fill("190");
  assert.equal(before - await kcal(), 360);
  await amount("Honey").fill("40");
  assert.equal(await amount("Soy sauce").inputValue(), "45");
  assert.equal(state.fits.length, 1);
  await sheet.getByRole("button", { name: "Fit again" }).click();
  await amount("Rice").and(page.locator("[aria-valuenow='290']")).waitFor();
  await amount("Rice").fill("");
  assert.equal(await sheet.getByRole("button", { name: "Log meal" }).isDisabled(), true, "an empty amount cannot be logged");

  await sheet.getByLabel("Fit to").selectOption({ label: "25% of what is left" });
  await sheet.getByText(/^998 kcal above your target\. Minced beef alone has 1,176 kcal\.$/).waitFor();
  await fits(); await shot("poor-fit");
  await sheet.getByLabel("Fit to").selectOption({ label: "As saved" });
  assert.equal(await amount("Rice").inputValue(), "200");
  assert.equal(await sheet.getByLabel("Target calories").count(), 0);
  assert.match(await cell("Fat", 1).innerText(), /over/, "more than what is left is said in words");
  await sheet.getByLabel("Fit to").selectOption({ label: "50% of what is left" });
  await amount("Rice").and(page.locator("[aria-valuenow='110']")).waitFor();
  assert.deepEqual(state.writes, [], "fitting changes nothing");
  assert.deepEqual(state.fits.map(fit => fit.share), [1, 1, 0.25, 0.5]);

  // A lost answer is retried with the same request ID.
  state.failLog = true;
  await sheet.getByRole("button", { name: "Log meal" }).click();
  await sheet.getByText(/Trying again will not log it twice/).waitFor();
  await sheet.getByRole("button", { name: "Log meal" }).click();
  await page.getByText(/^Logged Rice pan/).waitFor();
  await sheet.waitFor({ state: "hidden" });
  const logs = state.writes.filter(write => write[3] === "log").map(write => write[4]);
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[0], logs[1]);
  assert.deepEqual(logs[0].items.map(item => [item.position, item.foodId, item.unit, item.quantity]), [[0, "beef", "g", 400], [1, "rice", "g", 110], [2, "honey", "g", 20], [3, "soy", "ml", 23], [4, "egg", "g", 0]]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByText(/^Removed Rice pan/).waitFor();
  assert.deepEqual(state.writes.slice(2).map(write => [write[0], write[1], write[2], write[5]]), [0, 1, 2, 3].map(index => ["DELETE", "entries", "logged-" + index, "e1"]));
  assert.deepEqual(state.entries.map(item => item.id), ["e1"], "only the entries of the meal are removed");
  assert.deepEqual(state.errors, []);
  await page.close();
}

async function editorFlow(width) {
  const { page, state, sheet, amount, fits, shot } = await open(width, "meals", { meals: [pan(), broken()] });
  await page.getByRole("button", { name: /^Rice pan/ }).click();
  await sheet.getByRole("button", { name: "Edit meal" }).click();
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
  await page.getByRole("heading", { name: "Beef and rice" }).waitFor();
  assert.equal(state.dialogs.length, asked, "saving does not ask");
  const [method, , id, , body] = state.writes[0];
  assert.deepEqual([method, id, body.revision, body.name, body.notes], ["PUT", "pan", "m1", "Beef and rice", "Fry the beef first."]);
  assert.deepEqual(body.items.map(item => [item.foodId, item.mode, item.minimum ?? item.follows ?? null]), [["beef", "fixed", null], ["rice", "flexible", 150], ["soy", "follows", 3], ["egg", "flexible", 0], ["honey", "flexible", 15]]);
  state.accept = true;
  await page.locator("dialog[open]").getByRole("button", { name: "Delete" }).click();
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  assert.match(state.dialogs.at(-1), /Delete Beef and rice\? Logged food stays/);
  assert.equal(await page.getByRole("button", { name: /^Beef and rice/ }).count(), 0);

  // A changed unit blocks the meal until its amount is entered again.
  const fitted = state.fits.length;
  await page.getByRole("button", { name: /^Changed unit/ }).click();
  await sheet.getByRole("alert").getByText(/Soy sauce is now measured in ml/).waitFor();
  assert.equal(await sheet.getByRole("button", { name: "Log meal" }).isDisabled(), true);
  assert.equal(state.fits.length, fitted);
  await sheet.getByRole("button", { name: "Edit meal" }).click();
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
  await page.getByRole("button", { name: /^From today/ }).waitFor();
  assert.deepEqual(state.errors, []);
  await page.close();
}

try {
  for (const width of [320, 390, 800, 1280]) {
    await Promise.all([mealFlow(width), editorFlow(width)]);
    await todayFlow(width);
  }
} finally { await browser.close(); }
