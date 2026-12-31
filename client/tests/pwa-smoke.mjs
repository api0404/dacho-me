import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { PNG } from "pngjs";
const engine = process.env.PWA_ENGINE === "webkit" ? webkit : chromium;
const browser = await engine.launch();
const mobileOptions = { serviceWorkers: process.env.PWA_ENGINE === "webkit" ? "block" : "allow",
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const context = await browser.newContext(mobileOptions);
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const user = { id: "mobile-user", name: "Mobile tester", role: "admin", email: "mobile@example.test" };
let grants = { files: true, nutrition: true, weight: true, boostcamp: true };
let historyRefreshGate;
let syncRequests = 0;
let renphoSyncRequests = 0;
let renphoStatusGate;
const renpho = { connected: false, running: false, state: "disconnected" };
const sportRecords=[];
let activityReads = 0;
let trainingReads = 0, weightReads = 0, authenticated = true;
let releaseFirst;
const firstSave = new Promise(resolve => { releaseFirst = resolve; });
let posts = 0, failNext = false;
const bookings = [];
const records = new Map();
const food = { id: "food", name: "Test oats", brand: "", category: "Breakfast", unit: "g", favorite: true, typical: 100, suggested: 100,
  macros: { kcal: 400, protein: 10, carbs: 70, fat: 8 }, source: "Label", notes: "" };
const sessions = Array.from({ length: 20 }, (_, i) => ({
  id: "workout:" + i, day: "2026-11-29", startedAt: "2026-11-29T10:00:00Z", completedAt: null, durationSeconds: 5633,
  split: null, title: "Session " + i, inferred: false, count: 1, program: "Gym", orderSource: "boostcamp",
  exercises: [{ series: "squat", name: "Squat", mode: "barbell", perSide: false, target: null, sets: [{ id: "s" + i, pageId: "12345678-1234-1234-1234-" + String(i).padStart(12, "0"), order: 1, load: 50, reps: 8, rir: null, note: "" }] }],
}));
const source = "00000000-0000-0000-0000-000000000001";
const goals = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const emulateStandalone = process.env.PWA_STANDALONE !== "false";
if (emulateStandalone) await context.addInitScript(() => { Object.defineProperty(navigator, "standalone", { value: true }); });
await context.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copiedWorkout = text; } } }); });
async function mockWorkspace(route) {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  const json = value => route.fulfill({ json: value });
  if (path === "/auth/get-session") return json(authenticated ? { user } : null);
  if (path === "/api/boostcamp/status") return json({ notionConnected: true, boostcampConnected: true, dataSource: source, running: false, lastSuccess: syncRequests > 1 ? "2026-11-30T18:00:00Z" : null, error: null, result: { create: 0, update: 0, unchanged: 20, attention: false } });
  if (path === "/api/boostcamp/sync") {
    syncRequests++;
    if (syncRequests === 1) return route.fulfill({ status: 429, json: { error: "Sync temporarily unavailable. Try again." } });
    return json({ notionConnected: true, boostcampConnected: true, dataSource: source, running: true, error: null });
  }
  if (path === "/api/activity/settings") return json({ connected: true, source, timezone: "Europe/Vienna", keys: [], diagnostics: null, pending: [] });
  if (path === "/api/account/access") return json({ modules: grants });
  if (path === "/api/account/profile") return json({ ...user, modules: grants });
  if (path === "/api/account/public-pages") return json({ pages: [], collections: [], canCreateMultiple: true });
  if (path === "/api/training/sports/providers") return json({skiline:{state:"disconnected",connected:false,running:false,records:0,profiles:0,sessions:0,discovery:{total:18,completed:0,lastCompletedAt:null}}});
  if (path === "/api/training/sports/summary") return json({sessions:sportRecords.length,reviewRequired:0,sports:[],latest:sportRecords});
  if (path === "/api/training/sports" && req.method()==="POST"){const body=req.postDataJSON();const record={...body,id:"22d7628c-82ed-4e51-95aa-167ee504810d",origin:"manual",durationKind:"manual",sourceCount:0,reviewRequired:false,rpe:body.rpe??null,durationSeconds:body.durationSeconds??null};sportRecords.unshift(record);return json({id:record.id});}
  if (path === "/api/training/sports") return json({items:[...sportRecords,...sessions.map(s=>({id:s.id,day:s.day,title:s.split||s.title,sport:"Strength training",origin:"training",durationSeconds:s.durationSeconds,location:"",reviewRequired:false}))],nextOffset:null});
  if (path === "/api/training/occupancy") return json({ studios: [], studio: null, bedtime: null });
  if (path === "/api/training/analytics") { trainingReads++; return json({ connected: true, logSource: source, planSource: source, sessions, omitted: 0, program: { days: [], sets: null, versions: [], omitted: 0 }, planError: null, logError: null }); }
  if (path === "/api/weight/renpho") {
    await renphoStatusGate;
    return json(renpho);
  }
  if (path === "/api/weight/renpho/sync") {
    assert.equal(req.method(), "POST");
    renphoSyncRequests++;
    if (renphoSyncRequests === 2)
      return route.fulfill({ status: 429, json: { error: "Wait for the provider cooldown." } });
    return json(renpho);
  }
  if (path === "/api/weight/settings") return json({ connected: true, source, target: 80 });
  if (path === "/api/weight/measurements") { weightReads++; return json({ measurements: Array.from({ length: 14 }, (_, i) => { const day = new Date(Date.UTC(2026, 10, 29 - i * 2)).toISOString().slice(0, 10); return { id: "w" + i, day, time: "", stamp: day + "T12:00:00Z", kg: 76.8 - i * .08, source: "Manual", revision: "1", recordedAt: day + "T12:00:00Z" }; }), omitted: 0 }); }
  if (path === "/api/activity/history") { activityReads++; return json({ connected: true, source, timezone: "Europe/Vienna", from: "2026-11-23", to: "2026-11-30", days: Array.from({ length: 8 }, (_, index) => { const date = 23 + index, day = "2026-11-" + date, steps = index === 7 ? 8420 : 6000 + index * 1000; return { day, steps, capturedAt: day + "T23:00:00Z", buckets: Array.from({ length: 24 }, (_, hour) => ({ start: new Date(Date.UTC(2026, 10, date, hour)).toISOString(), end: new Date(Date.UTC(2026, 10, date, hour + 1)).toISOString(), steps: hour === 1 ? steps : 0, complete: true })) }; }) }); }
  if (path === "/api/nutrition/settings") return json({ connected: true, sources: { catalog: source, entries: source, daily: source, goals: source } });
  if (path === "/api/nutrition/history") {
    await historyRefreshGate;
    return json({ days: [] });
  }
  if (path === "/api/nutrition/meals") return json({ meals: [] });
  if (path === "/api/nutrition/plans/suggest") return json({ target: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, plans: [], skipped: [] });
  if (path === "/api/nutrition/goals") return json(goals);
  if (path === "/api/nutrition/foods") return json({ foods: [food] });
  if (path === "/api/nutrition/day") {
    const entries = [...records.values()];
    return json({ day: url.searchParams.get("date"), entries, count: entries.length, partial: !!entries.length,
      completeness: entries.length ? "Vollständig" : "", confidence: "", duplicateDay: false,
      totals: Object.fromEntries(Object.keys(goals).map(key => [key, entries.length ? entries.reduce((sum, entry) => sum + entry.macros[key], 0) : null])),
    });
  }
  if (path === "/api/nutrition/entries" && req.method() === "POST") {
    const data = req.postDataJSON(); posts++; bookings.push(data.bookingId);
    if (!records.has(data.bookingId)) records.set(data.bookingId, { id: data.bookingId, foodId: food.id, name: food.name, quantity: data.quantity, unit: "g", quantityStatus: "Genau", notes: "", revision: "1", source: "Manuell",
      macros: Object.fromEntries(Object.entries(food.macros).map(([key, value]) => [key, value * data.quantity / 100])),
    });
    if (posts === 1) { await firstSave; return route.abort("failed"); }
    if (failNext) { failNext = false; return route.abort("failed"); }
    return json(records.get(data.bookingId));
  }
  if (path === "/api/account/notion") return json({ connected: false });
  if (path === "/api/admin/users") return json({ users: [] });
  if (path === "/api/admin/invites") return json({ invites: [] });
  if (path === "/api/files") return json({ files: [], total: 0, hasMore: false, storage: { used: 0, quota: 1000, free: 1000, minimumFree: 0 } });
  if (path === "/api/bundles") return json({ bundles: [] });
  if (path === "/api/links") return json({ links: [] });
  if (path.startsWith("/api/")) return json({});
  return route.continue();
}
await context.route("**/*", mockWorkspace);
const page = await context.newPage();
page.setDefaultTimeout(12000);
await page.clock.setFixedTime(new Date("2026-11-30T18:00:00Z"));
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const tab = name => page.getByRole("navigation", { name: "Application tabs" }).getByRole("link", { name, exact: true });
try {
  await page.goto(base + "/training?session=workout%3A0#sessions");
  await page.getByRole("cell", { name: "50 kg", exact: true }).waitFor();
  assert.deepEqual(await page.getByRole("navigation", { name: "Application tabs" }).getByRole("link").allTextContents(), ["Home", "Nutrition", "Body", "Activity", "Goals"]);
  assert.equal(await tab("Activity").evaluate(el => getComputedStyle(el).color), "rgb(111, 159, 231)");
  const origin = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator(".activity-week-group").waitFor();
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForFunction(() => scrollY >= 395);
  await tab("Nutrition").click();
  const oats = page.getByRole("button", { name: /^Test oats/ });
  const logOats = page.getByRole("form", { name: "Log Test oats" }).getByRole("button", { name: /^Log/ });
  await oats.click();
  const quantity = page.getByRole("textbox", { name: "Amount (g)" });
  await quantity.fill("125,5");
  await quantity.press("Enter");
  await page.getByText("Saving…", { exact: true }).waitFor();
  await page.locator(".nutrition-intake .daily-intake-total").getByText(/^502 \//).waitFor();
  releaseFirst();
  await page.getByText(/Trying again will not log it twice/).waitFor();
  assert.equal(await page.getByText("Saving…", { exact: true }).count(), 0);
  assert.equal(await quantity.inputValue(), "125,5", "a failed save keeps the amount");
  assert.equal(await quantity.evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16), true);
  await logOats.click();
  await page.getByText("Logged Test oats · 125.5 g.", { exact: true }).waitFor();
  assert.equal(records.size, 1);
  assert.equal(bookings[0], bookings[1]);
  await tab("Activity").click();
  await page.waitForFunction(() => location.hash === "#sessions" && !location.search && scrollY >= 395);
  assert.equal(trainingReads, 1, "returning to a cached tab does not reload its data");
  assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
  await page.getByRole("searchbox", { name: "Filter sessions" }).fill("Session 0");
  await tab("Body").click();
  await page.getByRole("spinbutton", { name: "Weight (kg)", exact: true }).fill("76,25");
  await tab("Activity").click();
  assert.equal(await page.getByRole("searchbox", { name: "Filter sessions" }).inputValue(), "Session 0");
  await page.locator(".activity-week-group").getByRole("link", { name: /Session 0/ }).click();
  await page.getByRole("link", { name: "Squat", exact: true }).click();
  await page.waitForURL("**/training?exercise=squat#exercises");
  await page.goBack();
  await page.getByRole("cell", { name: "50 kg", exact: true }).waitFor();
  await page.goBack();
  assert.equal(await page.getByRole("searchbox", { name: "Filter sessions" }).inputValue(), "Session 0");
  await tab("Body").click();
  await page.getByRole("spinbutton", { name: "Weight (kg)", exact: true }).waitFor();
  assert.equal(await page.getByRole("spinbutton", { name: "Weight (kg)", exact: true }).inputValue(), "76,25");
  await page.getByRole("button", { name: "Body actions", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Body actions" });
  await sheet.waitFor();
  assert.equal(await page.locator("body").evaluate(node => node.style.overflow), "hidden");
  await page.goBack();
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("button", { name: "Body actions", exact: true }).evaluate(node => document.activeElement === node), true);
  const input = page.getByRole("spinbutton", { name: "Weight (kg)", exact: true });
  await input.focus();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - 300 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.waitForFunction(() => document.querySelector(".mobile-tab-bar").classList.contains("keyboard-hidden"));
  assert.equal(await page.locator("body").evaluate(node => getComputedStyle(node).position), "static");
  await page.evaluate(() => document.activeElement.blur());
  await page.waitForTimeout(40);
  assert.equal(await page.locator('.mobile-tab-bar').isVisible(),false,'tab bar stays hidden while the keyboard viewport is still closing');
  await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event("resize")); });
  await page.waitForFunction(()=>!document.querySelector('.mobile-tab-bar').classList.contains('keyboard-hidden'));
  // Test at the page boundary, where iOS can pan the visual viewport.
  const beforeBottomScroll = await page.evaluate(() => {
    const previous = scrollY;
    scrollTo(0, document.scrollingElement.scrollHeight);
    return previous;
  });
  assert.ok(await page.evaluate(() => Math.abs(document.scrollingElement.scrollHeight - innerHeight - scrollY) <= 1));
  assert.equal(await page.locator("html").evaluate(el => getComputedStyle(el).overscrollBehaviorY), emulateStandalone ? "none" : "auto");
  await page.evaluate(()=>{
    document.documentElement.style.setProperty('--app-safe-bottom','34px');
    Object.defineProperty(visualViewport,'height',{configurable:true,value:innerHeight-60});
    Object.defineProperty(visualViewport,'offsetTop',{configurable:true,value:20});
    visualViewport.dispatchEvent(new Event('scroll'));
  });
  await page.waitForTimeout(40);
  const docked = await page.locator(".mobile-tab-bar").evaluate((el, installed) => ({
    bottom: el.getBoundingClientRect().bottom,
    expected: (installed ? innerHeight : visualViewport.offsetTop + visualViewport.height) - 34,
  }), emulateStandalone);
  assert.ok(Math.abs(docked.bottom-docked.expected)<=1,'tab bar follows the visible viewport and safe area: '+JSON.stringify(docked));
  await page.evaluate(()=>{delete visualViewport.height;delete visualViewport.offsetTop;document.documentElement.style.removeProperty('--app-safe-bottom');visualViewport.dispatchEvent(new Event('scroll'));});
  await page.evaluate(previous => scrollTo(0, previous), beforeBottomScroll);
  await page.waitForTimeout(40);
  const restored=await page.locator('.mobile-tab-bar').evaluate(el=>Math.abs(el.getBoundingClientRect().bottom-(innerHeight-parseFloat(getComputedStyle(el).bottom))));
  assert.ok(restored<=1,'tab bar returns to the bottom after viewport recovery');
  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.waitForURL("**/more?settings=all");
  await page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link", { name: /^Appearance/ }).click();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  const appearancePanel = page.locator(".appearance-settings");
  const previewGrid = appearancePanel.locator(".appearance-preview-grid");
  const previewCard = appearancePanel.locator(".appearance-preview-card").first();
  const spacing = () => previewCard.evaluate(el => parseFloat(getComputedStyle(el).paddingTop));
  const gridGap = () => previewGrid.evaluate(el => parseFloat(getComputedStyle(el).gap));
  const initialPadding = await spacing(), initialGap = await gridGap();
  await appearancePanel.getByRole("button", { name: "Compact", exact: true }).click();
  assert.ok(await spacing() < initialPadding && await gridGap() < initialGap, "compact reduces global panel spacing");
  await appearancePanel.getByRole("button", { name: "Spacious", exact: true }).click();
  assert.ok(await spacing() > initialPadding && await gridGap() > initialGap, "spacious increases global panel spacing");
  await appearancePanel.getByRole("button", { name: "Forest", exact: true }).click();
  assert.equal(await appearancePanel.locator(".appearance-preview-link").evaluate(el => getComputedStyle(el).color), "rgb(52, 112, 75)");
  await appearancePanel.getByRole("button", { name: "Dark", exact: true }).click();
  await appearancePanel.getByRole("button", { name: "Contrast", exact: true }).click();
  assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(0, 0, 0)");
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#000");
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("dacho-appearance"))), { accent: "green", density: "spacious", surface: "contrast" });
  await appearancePanel.getByRole("button", { name: "Reset", exact: true }).click();
  assert.equal(await spacing(), initialPadding);
  assert.equal(await gridGap(), initialGap);
  assert.equal(await page.locator("html").getAttribute("data-accent"), "default");
  assert.equal(await page.locator("html").getAttribute("data-surface"), "default");
  await appearancePanel.getByRole("button", { name: "Light", exact: true }).click();
  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("dialog", { name: "More", exact: true }).getByRole("link", { name: "Pages", exact: true }).click();
  await page.waitForURL("**/pages");
  assert.equal(await page.getByRole("navigation", { name: "Application tabs" }).locator('[aria-current="page"]').count(), 0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.waitForURL("**/more?settings=appearance");
  for (const [width, height] of [[320, 740], [390, 844], [844, 390], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no overflow at ${width}`);
    if (width < 1101) {
      assert.equal(await page.locator(".dacho-menu-toggle").isVisible(), false);
      assert.ok(await page.locator("body").evaluate(node => parseFloat(getComputedStyle(node).paddingBottom)) >= 90);
    } else assert.equal(await page.locator(".mobile-app-header").isVisible(), false);
  }
  // Wide screens open Account directly; the overview remains a mobile route.
  // Wait for the async account form before leaving Account: WebKit can report
  // an aborted intercepted fetch as an access-control error on document navigation.
  const accountName = page.getByRole("textbox", { name: "Account name", exact: true });
  await page.goto(base + "/more?settings=all");
  await page.waitForURL("**/more?settings=account");
  await page.locator('.settings-navigation a[aria-current="page"][href="/more?settings=account"]').waitFor();
  await accountName.waitFor();
  await page.locator('.settings-navigation a[href="/more?settings=appearance"]').click();
  await page.waitForURL("**/more?settings=appearance");
  await page.getByRole("button", { name: "Light", exact: true }).waitFor();
  await page.goBack();
  await page.waitForURL("**/more?settings=account");
  await accountName.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/more?settings=all");
  await page.getByRole("navigation", { name: "Settings", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("settings"), "all");
  assert.equal(await page.locator(".settings-detail").count(), 0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForURL("**/more?settings=account");
  await accountName.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { if (location.search.includes("launch=app")) localStorage.setItem("dacho-last-route:mobile-user", "/training?session=workout%3A0#sessions"); });
  await page.goto(base + "/home?launch=app");
  if (emulateStandalone) {
    await page.waitForURL("**/training?session=workout%3A0#sessions");
    await page.getByRole("cell", { name: "50 kg", exact: true }).waitFor();
  } else {
    await page.waitForURL("**/home");
    await page.getByRole("heading", { name: "Today", exact: true }).waitFor();
  }
  const manifest = await page.request.get(base + "/manifest.json").then(response => response.json());
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/home?launch=app");
  assert.deepEqual(manifest.icons.map(({ sizes }) => sizes), ["192x192", "512x512"]);
  const touchIcon = await page.locator('link[rel="apple-touch-icon"][sizes="180x180"]').getAttribute("href");
  assert.equal(touchIcon, "/assets/app-icon-radiant-v2-ios-180.png");
  assert.deepEqual(manifest.icons.map(({ src }) => src), [
    "/assets/app-icon-radiant-v2-192.png",
    "/assets/app-icon-radiant-v2-512.png",
  ]);
  for (const { src, sizes } of [...manifest.icons, { src: touchIcon, sizes: "180x180" }]) {
    const response = await page.request.get(base + src);
    assert.ok(response.ok());
    assert.match(response.headers()["content-type"], /^image\/png/);
    const { width, height, data } = PNG.sync.read(await response.body());
    assert.equal(`${width}x${height}`, sizes);
    if (src === touchIcon) {
      const pixel = (x, y) => Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
      assert.deepEqual(pixel(0, 0), [0, 0, 0, 255], "black iOS icon background");
      assert.deepEqual(pixel(90, 90), [255, 255, 255, 255], "white iOS icon sun");
      for (let i = 0; i < data.length; i += 4) {
        assert.equal(data[i], data[i + 1], "grayscale icon");
        assert.equal(data[i], data[i + 2], "grayscale icon");
        assert.equal(data[i + 3], 255, "opaque icon");
      }
    }
  }
  assert.match(await page.locator('meta[name="viewport"]').getAttribute("content"), /viewport-fit=cover/);
  if (process.env.PWA_ENGINE !== "webkit") {
    const workerUrl = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
    assert.ok(workerUrl);
    assert.match(new URL(workerUrl).searchParams.get("release"), /^\/assets\/.+:[0-9a-f]{16}$/);
    const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(req => new URL(req.url).pathname)))).flat());
    assert.equal(cached.some(path => /\/(?:api|auth)\//.test(path)), false);
    assert.equal(cached.includes("/account"), false);
    await context.setOffline(true);
    await page.goto(base + "/nutrition");
    await page.getByRole("heading", { name: "You’re offline." }).waitFor();
    await context.setOffline(false);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("heading", { name: "Daily intake" }).waitFor();
  }
  await tab("Home").click();
  await page.locator(".home-nutrition .daily-intake-total").getByText(/^502 \//).waitFor();
  await page.locator(".home-activity .widget-metric-amount").getByText("8,420", { exact: true }).waitFor();
  await page.locator(".home-activity").getByText("Average 9,000", { exact: true }).waitFor();
  assert.equal(await page.locator(".home-movement-bars li").count(), 8, "seven days and the selected one");
  assert.equal(await page.locator(".home-card-content > .home-card:visible").count(), 6);
  assert.equal(await page.locator('[data-home-card="actions"]').count(), 0);
  await page.getByRole("button", { name: "Customize Home", exact: true }).click();
  const resizeNutrition = page.getByRole("button", { name: "Nutrition · Make half width", exact: true });
  if (engine === chromium) {
    const touch = await context.newCDPSession(page);
    async function drag(from, to) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await resizeNutrition.evaluate(button => button.scrollIntoView({ block: "center" }));
    const handle = await resizeNutrition.boundingBox();
    const y = Math.round(handle.y + handle.height / 2), x = Math.round(handle.x + handle.width / 2);
    assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("aria-label"), { x, y }), "Nutrition · Make half width");
    await drag({ x, y }, { x: x - 60, y });
    const moveNutrition = page.getByRole("button", { name: "Move Nutrition", exact: true });
    const moveWeight = page.getByRole("button", { name: "Move Weight", exact: true });
    await page.evaluate(() => scrollTo(0, 0));
    const [nutritionBox, weightBox] = await Promise.all([moveNutrition.boundingBox(), moveWeight.boundingBox()]);
    await drag({ x: Math.round(nutritionBox.x + 22), y: Math.round(nutritionBox.y + 22) },
      { x: Math.round(weightBox.x + 22), y: Math.round(weightBox.y + 22) });
    assert.equal(await page.locator("[data-home-card]").first().getAttribute("data-home-card"), "weight");
    await touch.detach();
  } else {
    await resizeNutrition.tap();
  }
  await page.getByRole("button", { name: "Done", exact: true }).click();
  assert.equal(await page.locator(".home-nutrition").getAttribute("data-width"), "half");
  await page.getByRole("button", { name: "Customize Home", exact: true }).click();
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  const homeEditor = page.getByRole("dialog", { name: "Add cards", exact: true });
  assert.equal(await homeEditor.getByText("Quick actions", { exact: true }).count(), 0);
  await homeEditor.getByRole("button", { name: "Restore default layout", exact: true }).click();
  await homeEditor.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("heading", { name: "Weekly trends", exact: true }).waitFor();
  const trendRange = page.getByLabel("Weekly trend range", { exact: true });
  assert.equal(await trendRange.inputValue(), "4");
  assert.equal(await page.locator(".weekly-trend-axis").count(), 0, "Home sparklines have no repeated axes");
  const weekly = page.locator(".home-weekly");
  assert.equal(await weekly.locator(".widget-chart-guide,.widget-chart-selection").count(), 0);
  const readingWeek = weekly.locator(".weekly-reading-label");
  const latestWeek = await readingWeek.textContent();
  const trainingTotal = page.locator(".weekly-trend-current").last();
  const latestTrainingTotal = (await trainingTotal.textContent()).trim();
  await weekly.getByRole("button", { name: "Previous week", exact: true }).click();
  assert.notEqual(await readingWeek.textContent(), latestWeek);
  assert.equal(await page.locator(".weekly-trend-current").count(), 4);
  assert.notEqual((await trainingTotal.textContent()).trim(), latestTrainingTotal);
  await weekly.getByRole("button", { name: "Next week", exact: true }).click();
  assert.equal(await readingWeek.textContent(), latestWeek);
  assert.ok(await weekly.getByRole("button", { name: "Next week", exact: true }).isDisabled());
  const chart = weekly.locator(".chart-inspection").last();
  await chart.focus();
  await chart.press("End");
  assert.match(await chart.getByRole("status").textContent(), /KW\d+/);
  await chart.press("Escape");
  await page.getByRole("button", { name: "Weekly breakdown", exact: true }).click();
  const weeklyTable = page.getByRole("table", { name: "Weekly averages and total training time" });
  for (const label of ["Week", "Calories kcal/day", "Steps per day", "Weight avg. kg", "Training total time"]) {
    await weeklyTable.getByRole("columnheader", { name: label, exact: true }).waitFor();
  }
  assert.equal(await page.locator(".home-weekly tbody tr").count(), 4, "recent recorded weeks are shown");
  await trendRange.selectOption("12");
  assert.equal(await page.locator(".home-weekly tbody tr").count(), 4, "empty calendar weeks are omitted from extended history");
  await trendRange.selectOption("4");
  await page.getByRole("button", { name: "Hide weekly breakdown" }).click();

  assert.equal(await page.getByRole("button", { name: "Sync all", exact: true }).count(), 0);

  assert.equal(await page.getByRole("button", { name: "Complete day", exact: true }).count(),0);

  await page.getByRole("link", { name: "Add food", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.matches('input.nutrition-search'));
  await tab("Home").click();
  await page.getByRole("link", { name: "Log weight", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.matches('.weight-add-form input[role="spinbutton"]'));
  await tab("Home").click();

  await page.locator(".home-nutrition .home-card-heading").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.PWA_SCREENSHOT) {
    for (const mode of ["Dark", "Light"]) {
      await page.getByRole("button", { name: "Account menu", exact: true }).click();
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link", { name: /^Appearance/ }).click();
      await page.getByRole("button", { name: mode, exact: true }).click();
      await tab("Home").click();
      await page.screenshot({ path: process.env.PWA_SCREENSHOT + "-" + mode.toLowerCase() + ".png", fullPage: true });
    }
  }
  let previousWeightReads = weightReads;
  failNext = true;
  await tab("Nutrition").click();
  await oats.click();
  await quantity.fill("100");
  await logOats.click();
  await page.getByText(/Trying again will not log it twice/).waitFor();
  await page.reload();
  await oats.click();
  await quantity.fill("100");
  await logOats.click();
  await page.getByText("Logged Test oats · 100 g.", { exact: true }).waitFor();
  assert.equal(records.size, 2, "reopening after an ambiguous save does not create a duplicate");
  assert.equal(bookings[2], bookings[3]);
  await tab("Home").click();
  await page.locator(".home-nutrition .daily-intake-total").getByText(/^902 \//).waitFor();
  await tab("Nutrition").click();
  await oats.click();
  await quantity.fill("200");
  await logOats.click();
  await page.getByText("Logged Test oats · 200 g.", { exact: true }).waitFor();
  await tab("Home").click();
  await page.locator(".home-nutrition .daily-intake-total").getByText(/^1,702 \//).waitFor();
  await page.getByLabel("Overview date", { exact: true }).fill("2026-11-29");
  await page.locator(".home-nutrition .home-card-heading").click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Log date"]')?.value === "2026-11-29" || [...document.querySelectorAll('input[type="date"]')].some(input => input.value === "2026-11-29"));
  assert.equal(new URL(page.url()).searchParams.get("date"), "2026-11-29");

  // Direct historical links work, but returning to Nutrition opens today's intake.
  await tab("Home").click();
  await tab("Nutrition").click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Log date"]')?.value === "2026-11-30");
  assert.equal(new URL(page.url()).searchParams.has("date"), false);
  // An old session-storage date must not override today after reloading.
  await page.evaluate(() => sessionStorage.setItem("dacho-view:/nutrition:day", JSON.stringify("2026-11-29")));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Log date"]')?.value === "2026-11-30");
  previousWeightReads = weightReads;


  await tab("Home").click();
  await page.getByRole("link", { name: "Set up shortcut", exact: true }).click();
  await page.getByRole("textbox", { name: "Activity shortcut name", exact: true }).fill("Health & Steps / iPhone");
  await page.getByRole("button", { name: "Save shortcut", exact: true }).click();
  await tab("Home").click();
  const shortcutLink = page.getByRole("link", { name: "Sync activity", exact: false });
  assert.equal(await shortcutLink.getAttribute("href"), "shortcuts://run-shortcut?name=Health%20%26%20Steps%20%2F%20iPhone");
  await page.reload();
  await shortcutLink.waitFor();
  const beforeActivityReturn = activityReads;
  // Native Shortcuts cannot run in headless browsers; verify the URL and resume read.
  await shortcutLink.evaluate(link => link.addEventListener("click", event => event.preventDefault(), { once: true }));
  await shortcutLink.click();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() => !document.querySelector('.home-activity[aria-busy="true"]'));
  assert.ok(activityReads > beforeActivityReturn);
  await page.waitForFunction(() => !document.querySelector('.home-card[aria-busy="true"]'));
  previousWeightReads = weightReads;

  // Long real-world names and iOS date-control internals must not widen Home.
  sessions[0].day = "2026-11-30";
  sessions[0].split = "TorsoTraining".repeat(18);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(base + "/home");
  await page.getByLabel("Overview date", { exact: true }).fill("2026-11-30");
  await page.locator(".home-training .widget-metric-value").filter({ hasText: sessions[0].split }).waitFor();
  await page.getByLabel("Overview date", { exact: true }).evaluate(input => { input.style.minWidth = "180px"; });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 320 && innerWidth === 320), true, "Home stays within the physical viewport with long titles and oversized date-control internals");
  await page.setViewportSize({ width: 390, height: 844 });
  previousWeightReads = weightReads;

  await page.goto(base + "/home");
  const toolbarBounds = async (label, title) => {
    const field = page.getByLabel(label, { exact: true });
    await field.waitFor();
    return field.evaluate((input, expectedTitle) => {
      const toolbar = input.closest(".page-toolbar");
      const title = toolbar.querySelector(".page-toolbar-title h2");
      const control = input.closest(".date-filter").getBoundingClientRect();
      const bounds = toolbar.getBoundingClientRect();
      const top = toolbar.closest(".page-body").getBoundingClientRect().top;
      const titleBounds = title.getBoundingClientRect();
      const center = (top + bounds.bottom) / 2;
      return {
        label: title.textContent.trim() === expectedTitle,
        size: [Math.round(bounds.height), Math.round(control.width), Math.round(control.height)],
        rightGap: Math.round(bounds.right - control.right),
        centered: [titleBounds, control].every(rect => Math.abs(rect.top + rect.height / 2 - center) <= 1),
      };
    }, title);
  };
  const activityBar = await toolbarBounds("Overview date", "Today");
  for (const [url, label, title] of [
    ["/weight", "Chart range", "Weight"],
    ["/nutrition", "Log date", "Daily intake"],
    ["/home", "Overview date", "Today"],
  ]) {
    await page.goto(base + url);
    const bar = await toolbarBounds(label, title);
    assert.deepEqual(bar, { ...activityBar, label: true, rightGap: 0, centered: true }, url + " matches Home toolbar geometry");
  }
  await page.goto(base + "/training");
  const activityNav = page.getByRole("navigation", { name: "Activity", exact: true });
  await activityNav.waitFor();
  assert.deepEqual(await activityNav.getByRole("link").allTextContents(), ["Sessions", "Training", "Sleep"]);
  await page.getByRole("heading", { name: "History" }).waitFor();
  await page.getByRole("link", { name: "Add activity", exact: true }).waitFor();
  for(const width of [320,375,390,430,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'session history fits');
    if(process.env.PWA_SCREENSHOT)await page.screenshot({path:process.env.PWA_SCREENSHOT+`-sessions-${width}.png`,fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("link", { name: /Steps today/ }).click();
  await page.getByRole("heading", { name: "Steps", exact: true }).waitFor();
  await page.locator(".steps-history").waitFor();
  assert.equal(await activityNav.count(),0,"detail view has no nested navigation");
  for(const width of [320,375,390,430,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const summary = page.locator("dl").filter({
      has: page.getByText("7-day average", { exact: true }),
    });
    await summary.waitFor();
    assert.equal(await summary.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),2);
    assert.equal(await page.locator('.steps-history').count(),1);
    if(process.env.PWA_SCREENSHOT)await page.screenshot({path:process.env.PWA_SCREENSHOT+`-steps-${width}.png`,fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});

  await page.getByRole("button", { name: "Activity actions", exact: true }).click();
  await page.getByRole("link", { name: "Activity settings", exact: true }).click();
  await page.getByRole("heading", { name: "Tracking preferences", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Preferred sleep time", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Gym occupancy", exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Boostcamp synchronization", exact: true }).count(), 0);
  assert.equal(new URL(page.url()).searchParams.get("settings"), "preferences");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("heading", { name: "Steps", exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "#movement");
  await page.goto(base + "/more?settings=boostcamp");
  await page.getByRole("button", { name: "Manage connection", exact: true }).waitFor();
  const syncButton = page.getByRole("button", { name: "Sync now", exact: true });
  await syncButton.click();
  await page.getByRole("alert").filter({ hasText: "Sync temporarily unavailable" }).waitFor();
  await syncButton.click();
  const syncing = page.getByRole("button", { name: "Syncing…", exact: true });
  await syncing.waitFor();
  assert.equal(await syncing.isDisabled(), true);
  await syncButton.waitFor();
  await page.getByText(/Last synced/).waitFor();
  assert.equal(syncRequests,2);
  assert.equal(await page.getByLabel("Boostcamp password", { exact: true }).count(), 0, "connected services hide credential forms");
  await page.getByRole("button", { name: "Manage connection", exact: true }).click();
  await page.getByLabel("Boostcamp password", { exact: true }).waitFor();
  await page.goto(base + "/training#activity");
  await page.getByRole("heading", { name: "Steps", exact: true }).waitFor();
  await page.goto(base + "/training#activity-settings");
  await page.getByRole("button", { name: "Save shortcut", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("settings"), "apple-health");

  await page.goto(base + "/training#movement");
  await page.getByLabel("Average period", { exact: true }).selectOption("monthly");
  await page.goto(base + "/weight");
  await page.getByLabel("Chart range", { exact: true }).selectOption("90D");
  await page.goto(base + "/nutrition#history");
  const nutritionRange = view => view.getByLabel("Date range", { exact: true });
  await nutritionRange(page).selectOption("30");
  const restarted = await browser.newContext({ ...mobileOptions, storageState: await context.storageState() });
  try {
    if (emulateStandalone)
      await restarted.addInitScript(() => { Object.defineProperty(navigator, "standalone", { value: true }); });
    await restarted.route("**/*", mockWorkspace);
    const fresh = await restarted.newPage();
    const historyRead = fresh.waitForRequest("**/api/nutrition/history?days=30", { timeout: 12_000 });
    await fresh.goto(base + (emulateStandalone ? "/home?launch=app" : "/nutrition#history"));
    await nutritionRange(fresh).waitFor();
    assert.equal(await nutritionRange(fresh).inputValue(), "30");
    await historyRead;
    await fresh.getByText("Data coverage", { exact: true }).waitFor();
    if (emulateStandalone) {
      const gesture = (dx, dy) => fresh.evaluate(async ({ dx, dy }) => {
        const target = document.querySelector("main");
        const dispatch = (type, x, y, ended = false) => {
          const event = new Event(type, { cancelable: true, bubbles: true });
          Object.defineProperty(event, "touches", { value: ended ? [] : [{ identifier: 1, clientX: x, clientY: y }] });
          target.dispatchEvent(event);
        };
        window.scrollTo({ top: 0, behavior: "instant" });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        dispatch("touchstart", 120, 180);
        dispatch("touchmove", 120 + dx, 180 + dy);
        dispatch("touchend", 120 + dx, 180 + dy, true);
      }, { dx, dy });
      let release;
      historyRefreshGate = new Promise(resolve => { release = resolve; });
      const indicator = fresh.getByRole("status").filter({ hasText: "Refreshing page" });
      try {
        await gesture(110, 30);
        await gesture(0, -120);
        assert.equal(await indicator.count(), 0, "sideways and upward gestures do not refresh");
        const originalDocument = await fresh.evaluate(() => performance.timeOrigin);
        const request = fresh.waitForRequest("**/api/nutrition/history?days=30", { timeout: 12_000 });
        await gesture(0, 130);
        await request;
        await indicator.waitFor();
        assert.equal(await nutritionRange(fresh).inputValue(), "30");
        assert.equal(await fresh.evaluate(() => performance.timeOrigin), originalDocument);
      } finally { release(); historyRefreshGate = undefined; }
      await indicator.waitFor({ state: "hidden" });
      assert.equal(renphoSyncRequests, 0, "Nutrition refresh does not queue a RENPHO sync");

      await fresh.goto(base + "/weight");
      await fresh.getByLabel("Chart range", { exact: true }).waitFor();
      const originalDocument = await fresh.evaluate(() => performance.timeOrigin);
      const pullWeight = async (resultPath) => {
        let finishStatus;
        renphoStatusGate = new Promise(resolve => { finishStatus = resolve; });
        try {
          const statusRead = fresh.waitForRequest("**/api/weight/renpho", { timeout: 12_000 });
          await gesture(0, 130);
          await Promise.all([statusRead, indicator.waitFor()]);
          const response = fresh.waitForResponse("**/api/weight/" + resultPath, { timeout: 12_000 });
          finishStatus();
          return await response;
        } finally {
          finishStatus();
          renphoStatusGate = undefined;
        }
      };
      await pullWeight("renpho");
      await indicator.waitFor({ state: "hidden" });
      assert.equal(renphoSyncRequests, 0, "Weight refresh skips an unconnected RENPHO account");

      Object.assign(renpho, { connected: true, state: "connected" });
      const readsBeforePull = weightReads;
      const queued = await pullWeight("renpho/sync");
      assert.equal(queued.status(), 200);
      await fresh.getByText("RENPHO sync queued.", { exact: true }).waitFor();
      await indicator.waitFor({ state: "hidden" });
      assert.equal(renphoSyncRequests, 1, "Weight pull-to-refresh queues exactly one RENPHO sync");
      assert.ok(weightReads > readsBeforePull, "Weight records reload during the pull");
      assert.equal(await fresh.evaluate(() => performance.timeOrigin), originalDocument);
      assert.equal(await fresh.getByLabel("Chart range", { exact: true }).inputValue(), "90D");

      const cooldown = await pullWeight("renpho/sync");
      assert.equal(cooldown.status(), 429);
      await fresh.getByText("Wait for the provider cooldown.", { exact: true }).waitFor();
      await indicator.waitFor({ state: "hidden" });
      assert.equal(renphoSyncRequests, 2, "server cooldown is surfaced without retrying");
    }
    await fresh.goto(base + "/training#movement");
    assert.equal(await fresh.getByLabel("Average period", { exact: true }).inputValue(), "monthly");
    await fresh.goto(base + "/weight");
    assert.equal(await fresh.getByLabel("Chart range", { exact: true }).inputValue(), "90D");

    await restarted.route("**/auth/get-session", route => route.fulfill({ json: { user: { ...user, id: "another-user" } } }));
    await fresh.goto(base + "/nutrition#history");
    await nutritionRange(fresh).waitFor();
    assert.equal(await nutritionRange(fresh).inputValue(), "7", "a different account gets its own preference");
  } finally { await restarted.close(); }

  previousWeightReads = weightReads;
  grants = { files: true, nutrition: true, weight: false, boostcamp: false };
  user.role = "user";
  await page.goto(base + "/weight");
  await page.getByRole("heading", { name: "Access unavailable" }).waitFor();
  assert.deepEqual(await page.getByRole("navigation", { name: "Application tabs" }).getByRole("link").allTextContents(), ["Home", "Nutrition", "Goals"]);
  assert.equal(weightReads, previousWeightReads, "denied direct URLs do not mount cached private views");
  authenticated = false;
  await page.goto(base + "/home");
  await page.getByRole("heading", { name: "Sign in", exact: true }).waitFor();
  assert.equal(await page.getByRole("navigation", { name: "Application tabs" }).count(), 0);
  assert.deepEqual(errors, []);
  console.log(`PWA shell (${process.env.PWA_ENGINE || "chromium"}): tab state, deep links, scroll, back, sheets, keyboard, appearance, cold launch, offline safety, permissions, optimistic rollback and idempotent retry passed.`);
} catch (cause) {
  console.error(JSON.stringify({ errors, url: page.url(), body: (await page.locator("body").innerText()).slice(0, 3000) }));
  throw cause;
} finally { releaseFirst(); await context.close(); await browser.close(); }
