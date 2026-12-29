import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const shots = process.env.PALETTE_SCREENSHOTS;
const browser = await (process.env.PWA_ENGINE === "webkit" ? webkit : chromium).launch();

async function open(options, modules = { nutrition: true, weight: true }) {
  const context = await browser.newContext({ serviceWorkers: "block", timezoneId: "Europe/Vienna", locale: "en-GB", deviceScaleFactor: shots ? 2 : 1, ...options });
  const state = { entries: [{ id: "old", revision: "r0", day: "2026-12-28", stamp: "2026-12-28T06:00:00.000Z", kg: 70.2, time: "07:00", source: "Manuell", recordedAt: "2026-12-28T06:00:00.000Z" }],
    bookings: [], deleted: [], lose: 0, fail: false, gate: undefined };
  await context.route("**/*", async route => {
    const request = route.request(), method = request.method(), url = new URL(request.url()), path = url.pathname;
    const json = value => route.fulfill({ json: value });
    if (path === "/auth/get-session") return json({ user: { id: "tester", name: "Tester", role: "user", email: "tester@example.test" } });
    if (path === "/api/account/access") return json({ modules, timezone: "Europe/Vienna" });
    if (path === "/api/nutrition/foods") return json({ foods: [{ id: "egg", name: "Fixture egg", brand: "", category: "", unit: "g", macros: { kcal: 150, protein: 5, carbs: 20, fat: 2 }, source: "", notes: "", favorite: false, typical: null, suggested: null, amountPerPiece: 60, uses: 1, portions: [] }] });
    if (path === "/api/nutrition/entries") { state.bookings.push(request.postDataJSON()); return json({}); }
    if (path === "/api/weight/measurements" && method === "POST") {
      const { booking, kg, day, time } = request.postDataJSON();
      state.bookings.push({ booking, kg, day, time });
      if (!state.entries.some(entry => entry.id === booking))
        state.entries.push({ id: booking, revision: "r1", day, stamp: "2026-12-29T11:00:00.000Z", kg, time: "12:00", source: "Manuell", recordedAt: "2026-12-29T11:00:00.000Z" });
      if (state.lose-- > 0) return route.abort("failed");
      return json(state.entries.find(entry => entry.id === booking));
    }
    if (path === "/api/weight/measurements") {
      await state.gate;
      return state.fail ? route.fulfill({ status: 503, json: { error: "Unavailable" } }) : json({ measurements: state.entries });
    }
    if (path.startsWith("/api/weight/measurements/") && method === "DELETE") {
      state.entries = state.entries.filter(entry => entry.id !== path.split("/").at(-1));
      state.deleted.push(url.search);
      return route.fulfill({ status: 204 });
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
  const review = palette.getByRole("form", { name: "Log weight" });
  return { context, page, errors, state, palette, review, input: palette.getByRole("combobox", { name: /^Search/ }), options: palette.getByRole("option"),
    confirm: review.getByRole("button", { name: /^(Log|Try again)/ }), undo: page.getByRole("button", { name: "Undo", exact: true }) };
}
const focused = locator => locator.evaluate(node => document.activeElement === node);
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/weight-${name}.png` });
const until = async (check, what) => {
  for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.fail("Timed out: " + what);
};

async function desktop() {
  const { context, page, errors, state, palette, review, input, options, confirm, undo } = await open({ viewport: { width: 1280, height: 800 } });
  await page.goto(base + "/goals");
  await page.getByRole("banner").getByRole("button", { name: "Search", exact: true }).waitFor();
  const search = async text => {
    await page.waitForFunction(() => !history.state?.dachoSheet);
    await page.keyboard.press("Control+k");
    await input.fill(text);
  };
  await search("gewicht 70,65");
  assert.deepEqual(await options.evaluateAll(items => items.map(item => item.getAttribute("aria-label"))), ["Log 70.65 kg, Body weight"]);
  // A held Enter key opens the review and stops there.
  await page.keyboard.down("Enter");
  await review.waitFor();
  await review.getByText("+0.45 kg since 28 Dec 2026").waitFor();
  assert.equal(await focused(confirm), true);
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(state.bookings.length, 0, "a held key does not log");
  await shot(page, "review");
  await page.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "gewicht 70,65");
  assert.equal(await focused(input), true);
  // A lost answer is repeated with the same booking.
  await input.press("Enter");
  await review.getByText("+0.45 kg").waitFor();
  state.lose = 1;
  await page.keyboard.press("Enter");
  await review.getByRole("alert").getByText("Trying again will not log it twice.").waitFor();
  await confirm.click();
  await page.getByText("Logged 70.65 kg.", { exact: true }).waitFor();
  assert.equal(await palette.isVisible(), false);
  assert.equal(state.entries.length, 2);
  assert.equal(state.bookings[0].booking, state.bookings[1].booking);
  assert.deepEqual({ ...state.bookings[0], booking: "" }, { booking: "", kg: 70.65, day: "2026-12-29", time: "" });
  await undo.click();
  await page.getByText("Removed 70.65 kg.", { exact: true }).waitFor();
  assert.deepEqual(state.deleted, ["?revision=r1"]);

  // A typo is far from the last weight.
  const before = state.bookings.length;
  await search("weight 7.65kg");
  await input.press("Enter");
  const check = review.getByRole("checkbox", { name: /Your last weight was 70\.2 kg\. Yes, 7\.65 kg is right/ });
  await check.waitFor();
  await page.keyboard.press("Enter");
  assert.equal(await focused(check), true, "Enter leads to what is missing");
  await shot(page, "unusual");
  await confirm.click({ force: true });
  assert.equal(state.bookings.length, before);
  await check.check();
  await confirm.dblclick();
  await undo.waitFor();
  await until(() => state.bookings.length > before, "the confirmed weight");
  assert.equal(state.bookings.length, before + 1, "a double click logs once");

  // Without the last weight nothing is logged unseen.
  let release;
  state.gate = new Promise(resolve => { release = resolve; });
  state.fail = true;
  await search("70 kg");
  await input.press("Enter");
  await review.getByText("Comparing with your last weight…").waitFor();
  await page.keyboard.press("Enter");
  release();
  await review.getByRole("checkbox", { name: /could not be loaded/ }).waitFor();
  assert.equal(state.bookings.length, before + 1);
  await page.keyboard.press("Escape");
  // The same guard for foods: a held key only reaches the button.
  await input.fill("fixture egg");
  await input.press("Enter");
  await palette.getByRole("combobox", { name: "Amount", exact: true }).fill("100 g");
  await page.keyboard.down("Enter");
  await palette.getByRole("button", { name: "Log 100 g" }).waitFor();
  for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(state.bookings.length, before + 1, "a held key does not log a food");
  assert.deepEqual(errors, []);
  await context.close();
}

async function phone(width) {
  const { context, page, errors, state, palette, review, input, options, confirm, undo } = await open({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
  await page.goto(base + "/nutrition");
  const button = page.getByRole("button", { name: "Search", exact: true });
  await button.tap();
  await input.fill("70.4 kg");
  await options.first().tap();
  await review.getByText("+0.2 kg").waitFor();
  for (const control of await review.getByRole("button").all()) assert.ok((await control.boundingBox()).height >= 44);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await shot(page, `phone-${width}`);
  // The keyboard returns only when the search has the focus before the tap ends.
  assert.equal(await review.getByRole("button", { name: "Back to search" }).evaluate(node => { node.click(); return document.activeElement?.getAttribute("role"); }), "combobox");
  await options.first().tap();
  await page.goBack();
  await palette.waitFor({ state: "hidden" });
  assert.equal(state.bookings.length, 0);
  await button.tap();
  await input.fill("70.4 kg");
  await options.first().tap();
  await review.getByText("+0.2 kg").waitFor();
  await confirm.tap();
  await undo.waitFor();
  assert.equal(state.bookings.length, 1);
  assert.deepEqual(errors, []);
  await context.close();
}

async function forbidden() {
  const { context, page, palette, input, options } = await open({ viewport: { width: 1280, height: 800 } }, { nutrition: false, weight: false, boostcamp: true });
  await page.goto(base + "/goals");
  await page.getByRole("banner").getByRole("button", { name: "Search", exact: true }).click();
  await input.fill("weight 70kg");
  await palette.getByText(/Nothing found/).waitFor();
  assert.equal(await options.count(), 0);
  await context.close();
}

try {
  await Promise.all([desktop(), phone(390).then(() => phone(320)), forbidden()]);
  console.log("Command palette weight: review, comparison, held keys, retry, undo, permission and touch passed.");
} finally {
  await browser.close();
}
