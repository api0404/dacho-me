import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const shots = process.env.PALETTE_SCREENSHOTS;
const engine = process.env.PWA_ENGINE === "webkit" ? webkit : chromium;
const browser = await engine.launch();
const all = { files: true, nutrition: true, weight: true, boostcamp: true, places: true, digital_activity: true, journal: true };
const totals = { kcal: null, protein: null, carbs: null, fat: null };
const placesDays = [];
const sessionQueries = [];

async function open(options, { role = "admin", modules = all, session = true } = {}) {
  const context = await browser.newContext({ serviceWorkers: "block", timezoneId: "Europe/Vienna", locale: "en-GB", ...options });
  await context.route("**/*", route => {
    const url = new URL(route.request().url()), path = url.pathname;
    const json = value => route.fulfill({ json: value });
    if (path === "/auth/get-session") return json(session ? { user: { id: "tester", name: "Tester", role, email: "tester@example.test" } } : null);
    if (path === "/api/account/access") return json({ modules, timezone: "Europe/Vienna" });
    if (path === "/api/nutrition/goals") return json({ kcal: 2000, protein: 150, carbs: 200, fat: 70 });
    if (path === "/api/nutrition/foods") return json({ foods: [] });
    if (path === "/api/nutrition/history") return json({ days: [] });
    if (path === "/api/nutrition/settings") return json({ connected: true });
    if (path === "/api/nutrition/day") return json({ day: url.searchParams.get("date"), entries: [], count: 0, partial: false, completeness: "", confidence: "", duplicateDay: false, totals });
    if (path === "/api/training/sports") {
      if (!url.searchParams.has("limit")) sessionQueries.push(url.search); // The limit read only collects sport names.
      const day = url.searchParams.get("from") || "2026-12-29";
      return json({ items: day === "2026-12-20" ? [] : [{ id: "s1", day, title: "Test climb", sport: "Bouldering", origin: "manual", durationSeconds: 3600, location: "", reviewRequired: false }], nextOffset: null });
    }
    if (path === "/api/training/sports/summary") return json({ sessions: 0, reviewRequired: 0, sports: [], latest: [] });
    if (path === "/api/activity/history") return json({ connected: false, days: [] });
    if (path === "/api/places/config") return json({ today: "2026-12-29", settings: { timezone: "Europe/Vienna", retentionDays: 180, streetMap: false }, trainingAvailable: false, zones: [], devices: [], categories: [] });
    // Only the requested day matters here; places-history-smoke covers its contents.
    if (path === "/api/places/history" || path === "/api/places/days") {
      if (path.endsWith("days")) placesDays.push(url.searchParams.get("from"));
      return route.fulfill({ status: 503, json: { error: "No history in this fixture." } });
    }
    if (path === "/api/goals/overview") return json({ connected: false, sources: null, types: ["body_weight"], goals: [], milestones: [], exercises: [], errors: [] });
    if (path.startsWith("/api/")) return json({});
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-12-29T11:00:00Z"));
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  return { context, page, errors, palette, input: palette.getByRole("combobox"), options: palette.getByRole("option") };
}
const names = options => options.evaluateAll(items => items.map(item => item.getAttribute("aria-label")));
const at = page => page.evaluate(() => location.pathname + location.search + location.hash);
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

async function desktop() {
  const { context, page, errors, palette, input, options } = await open({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1 });
  await page.goto(base + "/goals");
  const trigger = page.getByRole("banner").getByRole("button", { name: "Search", exact: true });
  await trigger.waitFor();
  await page.keyboard.press("Control+k");
  await palette.waitFor();
  assert.equal(await input.evaluate(node => document.activeElement === node), true);
  assert.deepEqual(await names(options), ["Home", "Nutrition", "Activity", "Body", "Places", "Timeline"], "main pages until something was visited");
  await shot(page, "desktop-empty");

  // Enter runs the selected row. Without a row it does nothing.
  await input.fill("zzzz");
  await palette.getByText(/Nothing found/).waitFor();
  await input.press("Enter");
  assert.equal(await palette.isVisible(), true);
  assert.equal(await at(page), "/goals");
  assert.equal(await input.getAttribute("aria-expanded"), "false");
  assert.equal(await input.getAttribute("aria-activedescendant"), null);

  await input.fill("schlaf");
  await palette.getByRole("status").getByText("3 results").waitFor();
  assert.deepEqual((await names(options)).slice(0, 2), ["Activity, Sleep", "Settings, Integrations, Sleep"]);
  const selected = () => palette.locator('[aria-selected="true"]');
  const active = async () => [await selected().getAttribute("id"), await input.getAttribute("aria-activedescendant")];
  let [id, described] = await active();
  assert.equal(id, described);
  await input.press("ArrowDown");
  assert.equal(await selected().getAttribute("aria-label"), "Settings, Integrations, Sleep");
  [id, described] = await active();
  assert.equal(id, described);
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  assert.equal(await selected().getAttribute("aria-label"), (await names(options)).at(-1), "the selection wraps around");
  await input.press("ArrowDown");
  await shot(page, "desktop-results");
  const entries = await page.evaluate(() => history.length);
  await input.press("Enter");
  await page.waitForURL("**/training#sleep");
  assert.equal(await palette.isVisible(), false);
  assert.equal(await page.evaluate(() => history.length), entries, "the palette leaves no extra history entry");
  assert.equal(await page.evaluate(() => document.body.style.overflow), "");
  await page.goBack();
  await page.waitForURL("**/goals");
  await page.goForward();
  await page.waitForURL("**/training#sleep");

  // Escape, the shortcut, the close button and a click outside all close it in place.
  for (const close of [
    () => page.keyboard.press("Escape"), () => page.keyboard.press("Control+k"),
    () => palette.getByRole("button", { name: "Close search" }).click(), () => page.mouse.click(20, 700), () => page.goBack(),
  ]) {
    await trigger.click();
    await palette.waitFor();
    assert.equal(await input.inputValue(), "", "it opens empty");
    await close();
    await palette.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !history.state?.dachoSheet);
    assert.equal(await at(page), "/training#sleep");
  }
  assert.equal(await trigger.evaluate(node => document.activeElement === node), true, "focus returns to the button");

  await trigger.click();
  assert.deepEqual(await names(options), ["Goals"], "recent pages leave out the current one");
  await palette.getByText("Recently visited", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /schlaf|zzzz/, "searches are not stored");

  // The page that is already open: close without leaving an entry behind.
  await page.waitForFunction(() => !history.state?.dachoSheet);
  await page.keyboard.press("Control+k");
  await input.fill("activity sleep");
  await input.press("Enter");
  await palette.waitFor({ state: "hidden" });
  await page.waitForFunction(() => !history.state?.dachoSheet);
  assert.equal(await at(page), "/training#sleep");

  // Days.
  const showsDay = async day => {
    for (let i = 0; i < 100 && placesDays.at(-1) !== day; i++) await page.waitForTimeout(20);
    assert.equal(placesDays.at(-1), day);
  };
  const go = async (query, row) => {
    await page.keyboard.press("Control+k");
    await input.fill(query);
    await options.filter({ hasText: row }).click();
    await palette.waitFor({ state: "hidden" });
  };
  await page.keyboard.press("Control+k");
  await input.fill("21.12");
  assert.deepEqual((await names(options)).map(name => name.split(",")[0]).sort(), ["Activity", "Nutrition", "Places"]);
  assert.match((await names(options))[0], /21 Dec 2026/);
  await shot(page, "desktop-day");
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await go("21.12", "Activity");
  await page.waitForURL("**/training?date=2026-12-21#all-sessions");
  await page.getByRole("heading", { name: "Monday 21 December 2026" }).or(page.getByRole("heading", { name: "Monday, 21 December 2026" })).waitFor();
  await page.getByRole("link", { name: /Test climb/ }).waitFor();
  assert.match(sessionQueries.at(-1), /from=2026-12-21&to=2026-12-21/);
  assert.equal(await page.getByRole("searchbox", { name: "Filter sessions" }).count(), 0);
  await shot(page, "desktop-training-day");
  await go("20.12", "Activity");
  await page.getByText("No activities on this day.", { exact: true }).waitFor();
  await page.getByRole("link", { name: "All sessions", exact: true }).click();
  await page.waitForURL("**/training#all-sessions");
  await page.getByRole("searchbox", { name: "Filter sessions" }).waitFor();
  assert.doesNotMatch(sessionQueries.at(-1), /from=/, "the day does not stay behind as a filter");
  await go("gestern", "Nutrition");
  await page.waitForURL("**/nutrition?date=2026-12-28#today");
  await go("gestern", "Places");
  await page.waitForURL("**/places?day=2026-12-28#history");
  await showsDay("2026-12-28");
  // Moving on inside History keeps the address, so the same day has to work again.
  await page.getByRole("button", { name: /^Previous/ }).click();
  await showsDay("2026-12-27");
  await go("gestern", "Places");
  await showsDay("2026-12-28");
  // Never opens over another dialog, where it could cost someone their input.
  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("dialog", { name: "More", exact: true }).waitFor();
  await page.keyboard.press("Control+k");
  assert.equal(await palette.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
}

async function phone(width) {
  const { context, page, errors, palette, input, options } = await open({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: shots ? 2 : 1 });
  await page.goto(base + "/nutrition");
  const button = page.getByRole("button", { name: "Search", exact: true });
  await button.waitFor();
  const box = await button.boundingBox();
  const tabs = await page.getByRole("navigation", { name: "Application tabs" }).boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  assert.ok(box.y + box.height <= tabs.y && box.x + box.width <= width, "the button is clear of the tab bar");
  await shot(page, `phone-${width}-button`);
  // Safari only opens the keyboard when focus moves before the handler returns.
  assert.equal(await button.evaluate(node => {
    node.click();
    return document.activeElement?.getAttribute("role");
  }), "combobox");
  await palette.waitFor();
  const attributes = await input.evaluate(node => ({
    size: parseFloat(getComputedStyle(node).fontSize), autocorrect: node.getAttribute("autocorrect"),
    autocapitalize: node.getAttribute("autocapitalize"), autocomplete: node.autocomplete, spellcheck: node.spellcheck,
  }));
  assert.ok(attributes.size >= 16);
  assert.deepEqual({ ...attributes, size: 16 }, { size: 16, autocorrect: "off", autocapitalize: "none", autocomplete: "off", spellcheck: false });
  // A keyboard of 300 px, with the visual viewport panned as Safari does.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - 300 });
    Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 40 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.waitForFunction(() => {
    const bottom = document.querySelector(".palette-panel").getBoundingClientRect().bottom;
    return Math.abs(bottom - (innerHeight - 260)) < 1;
  });
  await input.fill("s");
  const rects = await options.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
  assert.equal(rects.length, 8);
  assert.ok(rects.every(rect => rect.height >= 44), "rows are large enough to tap");
  const field = await input.boundingBox();
  assert.ok(rects[0].bottom <= field.y && field.y - rects[0].bottom < 20, "the best match is right above the input");
  assert.ok(rects[1].bottom <= rects[0].top + 1, "worse matches are further away");
  const panel = await page.locator(".palette-panel").boundingBox();
  assert.ok(panel.y >= 40, "nothing is hidden above the visible area");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await shot(page, `phone-${width}-results`);
  await input.press("ArrowUp");
  assert.equal(await options.nth(1).getAttribute("aria-selected"), "true", "arrows follow the screen");
  await page.goBack();
  await palette.waitFor({ state: "hidden" });
  assert.equal(await at(page), "/nutrition", "Back closes only the palette");
  await page.evaluate(() => {
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await button.tap();
  await input.fill("21.12");
  await options.filter({ hasText: "Places" }).tap();
  await page.waitForURL("**/places?day=2026-12-21#history");
  assert.equal(await palette.isVisible(), false);
  await page.goBack();
  await page.waitForURL(url => url.pathname === "/nutrition");
  assert.deepEqual(errors, []);
  await context.close();
}

async function permissions() {
  const member = await open({ viewport: { width: 1280, height: 800 } }, { role: "user", modules: { ...Object.fromEntries(Object.keys(all).map(key => [key, false])), nutrition: true } });
  await member.page.goto(base + "/home");
  await member.page.getByRole("button", { name: "Search", exact: true }).click();
  for (const query of ["admin", "sleep", "places", "files", "boostcamp"]) {
    await member.input.fill(query);
    assert.deepEqual(await names(member.options), [], query + " is not offered without permission");
  }
  await member.input.fill("gestern");
  assert.equal((await names(member.options)).length, 1);
  await member.context.close();

  const guest = await open({ viewport: { width: 1280, height: 800 } }, { session: false });
  await guest.page.goto(base + "/privacy");
  await guest.page.getByRole("link", { name: "Sign in", exact: true }).waitFor();
  await guest.page.keyboard.press("Control+k");
  assert.equal(await guest.palette.isVisible(), false);
  assert.equal(await guest.page.getByRole("button", { name: "Search", exact: true }).count(), 0);
  await guest.context.close();
}

try {
  await Promise.all([desktop(), phone(390).then(() => phone(320)), permissions()]);
  console.log("Command palette: keyboard, touch, days, history, permissions and recent pages passed.");
} finally {
  await browser.close();
}
