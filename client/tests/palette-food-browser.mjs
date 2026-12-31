import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const shots = process.env.PALETTE_SCREENSHOTS;
const browser = await (process.env.PWA_ENGINE === "webkit" ? webkit : chromium).launch();
const macros = (kcal) => ({ kcal, protein: 5, carbs: 20, fat: 2 });
const make = (id, name, more) => ({ id, name, brand: "", category: "", unit: "g", macros: macros(150), source: "Etikett", notes: "", favorite: false,
  typical: null, suggested: null, amountPerPiece: null, uses: 0, portions: [], ...more });
const catalog = () => [
  make("rice-dry", "Reis trocken", { macros: macros(350), uses: 2, portions: [{ quantity: 80 }] }),
  make("rice-cooked", "Reis gekocht", { macros: macros(130), uses: 5, portions: [{ quantity: 200 }, { quantity: 150 }] }),
  make("egg", "Fixture egg", { brand: "Fixture farm", amountPerPiece: 60, uses: 9, portions: [{ pieces: 2 }, { pieces: 3 }] }),
  make("dates", "Fixture dates", { macros: macros(300), uses: 1 }),
  make("milk", "Fixture milk", { unit: "ml", macros: macros(60), typical: 200 }),
  make("draft", "Fixture without values", { macros: { kcal: null, protein: null, carbs: null, fat: null } }),
];

async function open(options, modules = { nutrition: true, boostcamp: true }) {
  const context = await browser.newContext({ serviceWorkers: "block", timezoneId: "Europe/Vienna", locale: "en-GB", deviceScaleFactor: shots ? 2 : 1, ...options });
  const state = { foods: catalog(), entries: new Map(), bookings: [], deleted: [], created: 0, reads: 0, lose: 0, loseDelete: 0, gate: undefined };
  await context.route("**/*", async route => {
    const request = route.request(), method = request.method(), url = new URL(request.url()), path = url.pathname;
    const json = value => route.fulfill({ json: value });
    if (path === "/auth/get-session") return json({ user: { id: "tester", name: "Tester", role: "user", email: "tester@example.test" } });
    if (path === "/api/account/access") return json({ modules, timezone: "Europe/Vienna" });
    if (path === "/api/nutrition/foods") {
      if (method === "POST") { state.created++; return json({ id: "new" }); }
      state.reads++;
      await state.gate;
      return json({ foods: state.foods });
    }
    if (path === "/api/nutrition/entries" && method === "POST") {
      const values = request.postDataJSON(), food = state.foods.find(item => item.id === values.foodId);
      state.bookings.push(values);
      if (!state.entries.has(values.bookingId)) {
        const quantity = values.pieces ? values.pieces * values.amountPerPiece : values.quantity;
        state.entries.set(values.bookingId, { id: values.bookingId, foodId: food.id, name: food.name, quantity, unit: food.unit, notes: "", revision: "r1", source: "Manuell",
          quantityStatus: values.estimated ? "Geschätzt" : "Genau", macros: Object.fromEntries(Object.entries(food.macros).map(([key, value]) => [key, value * quantity / 100])),
          loggedQuantity: values.pieces ? { value: values.pieces, unit: "piece" } : null });
        if (values.pieces) food.amountPerPiece ??= values.amountPerPiece;
      }
      if (state.lose-- > 0) return route.abort("failed");
      return json(state.entries.get(values.bookingId));
    }
    if (path.startsWith("/api/nutrition/entries/") && method === "DELETE") {
      const id = path.split("/").at(-1);
      if (!state.entries.delete(id)) return route.fulfill({ status: 404, json: { error: "Entry not found." } });
      state.deleted.push(url.search);
      if (state.loseDelete-- > 0) return route.abort("failed");
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/nutrition/meals") return json({ meals: [] });
    if (path === "/api/nutrition/plans/suggest") return json({ target: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, plans: [], skipped: [] });
    if (path === "/api/nutrition/goals") return json({ kcal: 2000, protein: 150, carbs: 200, fat: 70 });
    if (path === "/api/nutrition/history") return json({ days: [] });
    if (path === "/api/nutrition/day") {
      const entries = [...state.entries.values()];
      return json({ day: url.searchParams.get("date"), entries, count: entries.length, partial: false, completeness: "", confidence: "",
        totals: Object.fromEntries(["kcal", "protein", "carbs", "fat"].map(key => [key, entries.length ? entries.reduce((sum, entry) => sum + entry.macros[key], 0) : null])) });
    }
    if (path === "/api/goals/overview") return json({ connected: false, sources: null, types: ["body_weight"], goals: [], milestones: [], exercises: [], errors: [] });
    if (path.startsWith("/api/")) return json({});
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-12-29T11:00:00Z"));
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  return { context, page, errors, state, palette, input: palette.getByRole("combobox", { name: /^Search/ }), options: palette.getByRole("option"),
    amount: palette.getByRole("combobox", { name: "Amount", exact: true }), chips: palette.getByRole("group", { name: "Usual amounts" }).getByRole("button"),
    confirm: palette.getByRole("button", { name: /^(Log|Try again)/ }), undo: page.getByRole("button", { name: "Undo", exact: true }) };
}
const names = options => options.evaluateAll(items => items.map(item => item.getAttribute("aria-label") ?? item.innerText.replace(/\s+/g, " ").trim()));
const selected = options => options.evaluateAll(items => items.findIndex(item => item.getAttribute("aria-selected") === "true"));
const focused = locator => locator.evaluate(node => document.activeElement === node);
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/food-${name}.png` });
const until = async (check, what) => {
  for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.fail("Timed out: " + what);
};

async function desktop() {
  const { context, page, errors, state, palette, input, options, amount, chips, confirm, undo } = await open({ viewport: { width: 1280, height: 800 } });
  await page.goto(base + "/goals");
  await page.getByRole("banner").getByRole("button", { name: "Search", exact: true }).waitFor();
  await page.keyboard.press("Control+k");
  const frequent = palette.getByRole("group", { name: "Log again" }).getByRole("option");
  await frequent.first().waitFor();
  assert.deepEqual(await names(frequent), ["Log Fixture egg, Fixture farm", "Log Reis gekocht", "Log Reis trocken", "Log Fixture dates"]);
  assert.equal(await selected(options), 0, "a page is selected, not a food");
  await shot(page, "empty");

  // Cooked or dry is for the person to decide, so Enter does nothing yet.
  await input.fill("reis");
  assert.deepEqual(await names(options), ["Log Reis gekocht", "Log Reis trocken"]);
  assert.equal(await selected(options), -1);
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
  await palette.getByRole("status").getByText("Several foods match").waitFor();
  await input.press("Enter");
  assert.equal(await input.isVisible(), true);
  await shot(page, "ambiguous");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("Enter");
  await amount.waitFor();
  assert.equal(await focused(amount), true);
  await palette.getByRole("heading", { name: /Reis trocken.*350 kcal \/ 100 g/ }).waitFor();
  assert.deepEqual(await chips.allInnerTexts(), ["80 g"]);
  assert.equal(await confirm.count(), 0, "nothing to confirm before an amount is chosen");
  // Escape goes back one step, with the search as it was.
  await page.keyboard.press("Escape");
  await input.waitFor();
  assert.equal(await input.inputValue(), "reis");
  assert.equal(await focused(input), true);

  // A bare number has two meanings, and neither is a default.
  await input.fill("egg");
  await input.press("Enter");
  await amount.fill("2");
  assert.deepEqual(await names(options), ["2 pieces ≈ 120 g 180 kcal", "2 g 3 kcal"]);
  assert.equal(await selected(options), -1);
  await amount.press("Enter");
  assert.equal(await confirm.count(), 0);
  await amount.press("ArrowDown");
  await amount.press("Enter");
  assert.equal(await focused(confirm), true, "Enter leads to the confirmation instead of logging");
  assert.equal(state.bookings.length, 0);
  assert.match(await palette.getByRole("region", { name: "Review" }).innerText(), /Fixture egg[\s\S]*180 kcal[\s\S]*2 pieces ≈ 120 g · Estimated[\s\S]*29 Dec 2026/);
  await shot(page, "review");
  await page.keyboard.press("Enter");
  await page.getByText("Logged Fixture egg · 2 pieces ≈ 120 g.", { exact: true }).waitFor();
  assert.equal(await palette.isVisible(), false);
  const { bookingId, ...values } = state.bookings[0];
  assert.match(bookingId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(values, { day: "2026-12-29", foodId: "egg", pieces: 2, amountPerPiece: 60, estimated: true });
  await undo.click();
  await page.getByText("Removed Fixture egg.", { exact: true }).waitFor();
  assert.deepEqual(state.deleted, ["?revision=r1"]);
  assert.equal(state.entries.size, 0);

  // Logging the same thing again is a new entry; a lost answer is not.
  const pick = async (food, value) => {
    await page.waitForFunction(() => !history.state?.dachoSheet);
    await page.keyboard.press("Control+k");
    await input.fill(food);
    await input.press("Enter");
    await amount.fill(value);
    await amount.press("Enter");
  };
  await pick("egg", "2 stk");
  state.lose = 1;
  await confirm.click();
  await palette.getByRole("alert").getByText("Could not confirm the save. Trying again will not log it twice.").waitFor();
  assert.equal(state.entries.size, 1);
  await confirm.click();
  await undo.waitFor();
  assert.equal(state.entries.size, 1, "the retry found the first booking");
  assert.equal(state.bookings.at(-1).bookingId, state.bookings.at(-2).bookingId);
  await pick("egg", "2 stk");
  await confirm.click();
  await until(() => state.entries.size === 2, "a second portion");
  await undo.waitFor();
  // An undo whose answer got lost can be repeated.
  state.loseDelete = 1;
  await undo.click();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByText("Removed Fixture egg.", { exact: true }).waitFor();
  assert.equal(state.entries.size, 1);

  // A missing piece size is asked for, never guessed.
  await pick("fixture dates", "3");
  assert.deepEqual(await names(options), ["3 pieces Weight per piece needed", "3 g 9 kcal"]);
  await options.first().click();
  const size = palette.getByRole("textbox", { name: /How much does one piece weigh/ });
  assert.equal(await focused(size), true);
  assert.equal(await confirm.isDisabled(), true);
  await size.fill("8,5");
  await palette.getByText("3 pieces ≈ 25.5 g · Estimated").waitFor();
  await shot(page, "size");
  await size.press("Enter");
  assert.equal(await focused(confirm), true);
  await page.keyboard.press("Enter");
  await page.getByText("Logged Fixture dates · 3 pieces ≈ 25.5 g.", { exact: true }).waitFor();
  assert.equal(state.bookings.at(-1).amountPerPiece, 8.5);
  await pick("fixture dates", "2 stk");
  await palette.getByText("2 pieces ≈ 17 g · Estimated").waitFor();
  assert.equal(await size.count(), 0, "it is only asked for once");

  // Unusual amounts need their own confirmation.
  const before = state.bookings.length;
  await amount.fill("1500g");
  await amount.press("Enter");
  const check = palette.getByRole("checkbox", { name: /Yes, 1,500 g is right/ });
  assert.equal(await focused(check), true);
  assert.equal(await confirm.isDisabled(), true);
  await shot(page, "unusual");
  await check.check();
  await amount.fill("1600g");
  await amount.press("Enter");
  assert.equal(await check.count() + await palette.getByRole("checkbox").count(), 1);
  assert.equal(await palette.getByRole("checkbox").isChecked(), false, "another amount needs another confirmation");
  await palette.getByRole("checkbox").check();
  assert.equal(state.bookings.length, before);
  await confirm.dblclick();
  await until(() => state.bookings.length > before, "the unusual amount");
  await undo.waitFor();
  assert.equal(state.bookings.length, before + 1, "a double click logs once");

  await pick("milk", "100 g");
  await palette.getByText("This food is measured in ml.").waitFor();
  assert.equal(await confirm.count(), 0);
  await page.keyboard.press("Escape");

  // Foods without nutrition values cannot be logged. Unknown ones only open the form.
  await input.fill("quinoa");
  assert.deepEqual(await names(options), ["New food “quinoa”"]);
  await input.press("Enter");
  const form = page.locator(".nutrition-tracker .food-edit");
  await form.waitFor();
  assert.equal(await form.getByLabel("Name", { exact: true }).inputValue(), "quinoa");
  assert.equal(await page.evaluate(() => location.search + location.hash), "#foods");
  assert.equal(state.created, 0);
  assert.equal(await palette.isVisible(), false);
  // Closing the form stays on Foods, and the same works from the page itself.
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => location.pathname + location.search + location.hash), "/nutrition#foods");
  await page.waitForFunction(() => !history.state?.dachoSheet);
  await page.keyboard.press("Control+k");
  await input.fill("amaranth");
  await input.press("Enter");
  await until(async () => await form.getByLabel("Name", { exact: true }).inputValue() === "amaranth", "the second name");
  assert.deepEqual(errors, []);
  await context.close();
}

async function phone(width) {
  const { context, page, errors, state, palette, input, options, amount, chips, confirm, undo } = await open({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
  await page.goto(base + "/nutrition");
  await page.getByRole("button", { name: "Search", exact: true }).tap();
  await palette.getByRole("group", { name: "Log again" }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - 300 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.waitForFunction(() => Math.abs(document.querySelector(".palette-panel").getBoundingClientRect().bottom - (innerHeight - 300)) < 1);
  const groups = await palette.getByRole("group").evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  assert.ok(groups[0] > groups[1], "pages are next to the input, foods above them");
  await shot(page, `phone-${width}-empty`);
  await input.fill("egg");
  // Focus has to be in the amount field before the tap handler returns.
  assert.equal(await options.first().evaluate(node => {
    node.click();
    return document.activeElement?.getAttribute("aria-label");
  }), "Amount");
  const field = await amount.evaluate(node => ({ size: parseFloat(getComputedStyle(node).fontSize), mode: node.inputMode, bottom: node.getBoundingClientRect().bottom }));
  assert.ok(field.size >= 16 && field.mode === "decimal");
  assert.ok(400 - field.bottom < 30, "the amount stays right above the keyboard");
  assert.deepEqual(await chips.allInnerTexts(), ["1 piece", "2 pieces", "3 pieces"]);
  await shot(page, `phone-${width}-chips`);
  await chips.getByText("2 pieces").tap();
  assert.equal(await chips.nth(1).getAttribute("aria-pressed"), "true");
  assert.equal(await focused(amount), true, "the keyboard stays open");
  assert.equal(state.bookings.length, 0, "a chip does not log");
  const fits = async () => {
    const box = await confirm.boundingBox();
    assert.ok(box.height >= 44 && box.y + box.height <= 400, "the confirmation is above the keyboard");
    for (const control of await palette.locator("button:visible, [role=option]:visible").all()) assert.ok((await control.boundingBox()).height >= 44);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  };
  await fits();
  await shot(page, `phone-${width}-review`);
  await amount.fill("4");
  await options.first().tap();
  await fits();
  await shot(page, `phone-${width}-number`);
  await confirm.tap();
  await undo.waitFor();
  assert.equal(state.entries.size, 1);
  await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event("resize")); });
  await page.getByRole("listitem").filter({ hasText: "Fixture egg" }).getByText(/4 pieces/).waitFor();
  await undo.tap();
  await page.getByText("Removed Fixture egg.", { exact: true }).first().waitFor();
  await page.waitForFunction(() => !history.state?.dachoSheet);
  // Back closes the palette from the second step as well.
  await page.getByRole("button", { name: "Search", exact: true }).tap();
  await input.fill("egg");
  await options.first().tap();
  await amount.waitFor();
  await page.goBack();
  await palette.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => location.pathname), "/nutrition");
  await page.getByRole("button", { name: "Search", exact: true }).tap();
  await input.waitFor();
  assert.equal(await amount.isVisible(), false, "it opens with the search again");
  assert.deepEqual(errors, []);
  await context.close();
}

async function slowAndForbidden() {
  const slow = await open({ viewport: { width: 1280, height: 800 } });
  let release;
  slow.state.gate = new Promise(resolve => { release = resolve; });
  await slow.page.goto(base + "/goals");
  await slow.page.getByRole("banner").getByRole("button", { name: "Search", exact: true }).click();
  await slow.input.fill("fixture");
  await slow.palette.getByText("Loading foods…").waitFor();
  await slow.input.fill("sleep");
  assert.equal((await names(slow.options))[0], "Activity, Sleep");
  await slow.input.press("ArrowDown");
  const chosen = (await names(slow.options))[await selected(slow.options)];
  slow.state.foods.push(make("sleep-tea", "Sleep", { uses: 99 }));
  release();
  await until(async () => (await names(slow.options)).includes("Log Sleep"), "the foods");
  assert.equal((await names(slow.options))[await selected(slow.options)], chosen, "late foods do not move the selection");
  assert.equal(slow.state.reads, 1);
  await slow.context.close();

  const other = await open({ viewport: { width: 1280, height: 800 } }, { nutrition: false, boostcamp: true });
  await other.page.goto(base + "/goals");
  await other.page.getByRole("banner").getByRole("button", { name: "Search", exact: true }).click();
  await other.input.fill("quinoa");
  await other.palette.getByText(/Nothing found/).waitFor();
  assert.equal(await other.options.count(), 0);
  await other.input.press("Enter");
  assert.equal(await other.palette.isVisible(), true, "Enter without a row does nothing");
  assert.equal(await other.input.getAttribute("aria-expanded"), "false");
  assert.equal(await other.input.getAttribute("aria-activedescendant"), null);
  assert.equal(other.state.reads, 0, "foods are not requested without access");
  await other.context.close();
}

try {
  await Promise.all([desktop(), phone(390).then(() => phone(320)), slowAndForbidden()]);
  console.log("Command palette foods: choice, pieces, unusual amounts, retry, undo, new foods and touch passed.");
} finally {
  await browser.close();
}
