import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
const unexpected = [];
page.on("pageerror", error => unexpected.push(error.message));
page.on("request", request => { if (!request.url().startsWith(base) && !request.url().startsWith("blob:")) unexpected.push(request.url()); });
const user = { id: "mock", name: "Synthetic user", role: "user" };
const day = "2026-03-29", start = Date.parse("2026-03-28T23:00:00Z");
const h = 3_600_000;
const zone = { id: "zone", name: "Training Studio", category: "Training", lat: 48.11111, lon: 14.22222,
  radius: 150, color: "#769bc9", notes: "", icon: "training", enabled: true, sync: true };
const device = { id: "phone", name: "Example iPhone", tracker: "IP", sourceKind: "owntracks", linkedDeviceId: null, revokedAt: null, createdAt: start, lastLocation: { lat: 48.112, lon: 14.224, stamp: start + 13*h, accuracy: 10 },
  status: "Reporting", lastReceived: start + 13*h, battery: { battery: 62, charging: 1 }, syncEnabled: true, syncRequested: null, syncSent: start + 12*h, syncVerified: null, syncRemovals: 0 };
const shortcut = { ...device, id: "shortcut", name: "Example iPhone Shortcut", tracker: "SC", sourceKind: "shortcut", linkedDeviceId: device.id, syncEnabled: false, syncSent: null };
const config = { settings: { timezone: "Europe/Vienna", retentionDays: 180, streetMap: false, reconstruction: { bridgeMinutes: 1440, ongoingMinutes: 360, geofenceHours: 24 } }, today: day, zones: [zone],
  devices: [device, shortcut, { ...device, id: "tablet", name: "Example iPad", tracker: "TB" }], categories: ["Home", "Education", "Work", "Training", "Social", "Shopping", "Leisure", "Travel", "Other", "Custom"], trainingAvailable: false };
const visit = { start: start + 10*h, end: start + 12*h, zoneId: zone.id, deviceId: device.id, method: "confirmed", open: false };
const movement = { observedMeters: 2320, legCount: 6, tripCount: 1, travelDuration: h/2, commuteDuration: 0, pairs: [] };
const totals = { known: 2*h, movement: h/2, unknown: 10.5*h };
const analysis = { timezone: "Europe/Vienna", from: day, to: day, today: day, start, end: start + 13*h, calendarEnd: start + 23*h,
  current: null, lastPlace: visit, sampleCount: 6, totals, mobility: movement, byCategory: [{ name: "Training", duration: 2*h }],
  spans: [{ start, end: start+10*h, type: "unknown" }, { start: visit.start, end: visit.end, type: "known", zoneId: zone.id, method: "confirmed" },
    { start: start+12*h, end: start+12.5*h, type: "movement" }, { start: start+12.5*h, end: start+13*h, type: "unknown" }],
  byZone: [{ id: zone.id, name: zone.name, duration: 2*h, count: 1, average: 2*h }],
  periods: { count: 1, days: [], weeks: [], months: [], daily: [], weekdayAverage: null, weekendAverage: 2*h },
};
const points = [{ ...device.lastLocation, id: 2 }, { id: 1, lat: zone.lat, lon: zone.lon, stamp: visit.start }].reverse();
const geometry = { points, segments: [points] };
const outside = { lat: 48.12, lon: 14.23 };
const measurements = [
  { id: 1, kind: "location", stamp: visit.start, device_id: device.id, lat: zone.lat, lon: zone.lon, accuracy: 10, transition: null, region: null },
  { id: 2, kind: "location", stamp: visit.end + 1, device_id: device.id, ...outside, accuracy: 10, transition: null, region: null },
  { id: 3, kind: "transition", stamp: visit.end, device_id: device.id, lat: null, lon: null, accuracy: null, transition: "leave", region: zone.name },
];

const configuration = { _type: "configuration", mode: 3, url: "https://app.dacho.me/api/integrations/owntracks",
  username: "test-device", deviceId: "test-device", tid: "IP", password: "synthetic-password", monitoring: 1 };
let saved, historyDate, historyDevice, tileRequests = 0, mapRequests = 0, lastBounds;
let openVisit = false;
const openEnd = visit.end + 4 * 60_000;
const currentVisit = { ...visit, open: true, method: "inferred" };
const openHistory = { ...analysis, end: openEnd, current: currentVisit, lastPlace: currentVisit,
  totals: { known: 2*h, movement: 0, unknown: 10*h + 4*60_000 },
  spans: [{ start, end: visit.start, type: "unknown" }, { start: visit.start, end: visit.end, type: "known", zoneId: zone.id, method: "inferred" }, { start: visit.end, end: openEnd, type: "unknown" }] };
const searchTerms = [], categoryChanges = [];
config.ownCategories = ["Custom"];
const publicPlace = { name: "Synthetic School", address: "Example Street 1, 1000 Example, Austria", lat: 48.201, lon: 14.627 };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=", "base64");
await page.route("**/auth/get-session", route => route.fulfill({ json: { user } }));
await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { places: true, files: true, nutrition: true, weight: true, boostcamp: true } } }));
await page.route("**/api/places/**", route => {
  const request = route.request(), { pathname } = new URL(request.url());
  switch (pathname.replace("/api/places/", "")) {
    case "config": return route.fulfill({ json: config });
    case "categories/Custom": {
      const next = request.method() === "PUT" ? request.postDataJSON().name : undefined;
      categoryChanges.push([request.method(), next]);
      config.ownCategories = next ? [next] : [];
      config.categories = config.categories.flatMap(name => name !== "Custom" ? [name] : next ? [next] : []);
      return route.fulfill({ json: { categories: config.categories } });
    }
    case "zones/durations": return route.fulfill({ json: { durations: { [zone.id]: 2*h, frequent: 5*h } } });
    case "overview": return route.fulfill({ json: { today: analysis, weekly: analysis, recentVisits: [visit], map: geometry } });
    case "history": {
      const url = new URL(request.url());
      historyDate = url.searchParams.get("from");
      historyDevice = url.searchParams.get("device");
      return route.fulfill({ json: openVisit ? openHistory : analysis });
    }
    case "settings": config.settings = request.postDataJSON(); return route.fulfill({ json: config.settings });
    case "map-tiles": {
      const coordinates = request.postDataJSON();
      assert.deepEqual(Object.keys(coordinates).sort(), ["x", "y", "z"]);
      tileRequests++;
      return route.fulfill({ contentType: "image/png", body: png });
    }
    case "geocode": {
      const body = request.postDataJSON();
      assert.deepEqual(Object.keys(body), ["query"]);
      searchTerms.push(body.query);
      return body.query === "unavailable" ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { items: [publicPlace] } });
    }
    case "map": mapRequests++; lastBounds = request.postDataJSON().bounds; return route.fulfill({ json: geometry });
    case "days": return route.fulfill({ json: { timezone: "Europe/Vienna", today: day, filtered: false, next: null, days: [{
      day, start, end: start + 23*h, totals: { places: 2*h, likely: 0, stops: 0, travel: 0, unclear: 10*h }, bar: [],
      carry: { kind: "unclear", start: start - h, end: visit.start, samples: 0 },
      items: [{ kind: "visit", start: visit.start, end: visit.end, zoneId: zone.id, deviceId: device.id, reconstructed: 0,
        method: openVisit ? "inferred" : "confirmed", ...(openVisit && { open: true }) }] }] } });
    case "measurements": return route.fulfill({ json: { items: measurements, next: null } });
    case "zones": saved = request.postDataJSON(); return route.fulfill({ status: 201, json: zone });
    case "devices/phone/sync": {
      const body = request.postDataJSON();
      assert.deepEqual(body, { enabled: true, queue: true, remove: false });
      device.syncRequested = start + 13*h;
      return route.fulfill({ json: device });
    }
    case "devices/phone/rotate": return route.fulfill({ json: { device, configuration: { ...configuration, password: "rotated-password" } } });
    case "devices": return route.fulfill({ json: request.method() === "POST" ? { device, configuration } : { devices: config.devices } });
    default: return route.fulfill({ status: 404, json: {} });
  }
});
try {
  await page.goto(base + "/more");
  await page.getByRole("link", { name: "Places", exact: true }).click();
  await page.getByRole("heading", { name: "Training Studio" }).waitFor();
  await page.getByRole("heading", { name: "Today" }).waitFor();
  assert.equal(await page.locator(".places-overview-layout").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 1);
  const todayStats = page.locator(".places-today-stats dd").first();
  assert.equal(await todayStats.innerText(), "2h 0m");
  assert.equal(await todayStats.getAttribute("aria-label"), "2h 0m");
  assert.equal(await todayStats.evaluate(el => getComputedStyle(el).whiteSpace), "nowrap");
  const recentStart = page.locator(".places-recent-visit-start").first();
  assert.equal(await recentStart.innerText(), await page.evaluate(value => new Intl.DateTimeFormat(undefined, { timeZone: "Europe/Vienna", timeStyle: "short" }).format(value), visit.start));
  assert.equal(await recentStart.getAttribute("datetime"), new Date(visit.start).toISOString());
  assert.equal(await page.getByText("Coverage", { exact: true }).count(), 0);
  assert.equal(await page.getByText(/Striped gaps:|Striped segment:/).count(), 0);
  assert.equal(tileRequests, 0);
  assert.equal(await page.locator("nav").getByRole("link", { name: "Places", exact: true }).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-places-mobile.png", fullPage: true });
  await page.getByRole("link", { name: "History", exact: true }).first().click();
  await page.getByRole("region", { name: "Timeline", exact: true }).getByText(zone.name, { exact: true }).waitFor();
  assert.equal(await page.getByLabel("From", { exact: true }).isVisible(), false);
  await page.getByRole("button", { name: "Previous period" }).click();
  await page.getByRole("region", { name: "Timeline", exact: true }).getByText(zone.name, { exact: true }).waitFor();
  assert.equal(historyDate, "2026-03-28");
  await page.getByRole("button", { name: "Next period" }).click();
  await page.getByRole("region", { name: "Timeline", exact: true }).getByText(zone.name, { exact: true }).waitFor();
  assert.equal(historyDate, day);
  await page.getByRole("button", { name: "History filters" }).click();
  await page.getByRole("dialog", { name: "History filters" }).waitFor();
  await page.locator("#places-history-filters").getByRole("combobox", { name: /^Device/ }).selectOption(device.id);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByRole("region", { name: "Timeline", exact: true }).getByText(zone.name, { exact: true }).waitFor();
  assert.equal(historyDevice, device.id);
  assert.equal(await page.getByRole("heading", { name: "History", exact: true }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Places settings" }).count(), 0);
  openVisit = true;
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await page.locator(".places-day-list").getByText(/last seen/).waitFor();
  assert.equal(await page.getByText(/Striped segment:/).count(), 0);
  assert.equal(await page.locator(".places-day-list > li").count(), 2);
  assert.equal(await page.locator(".places-time-pending").count(), 1);
  await page.getByRole("group", { name: "Day timeline" }).getByRole("button", { name: /Training Studio/ }).click();
  await page.locator(".places-time-selection").getByText("Training Studio", { exact: true }).waitFor();
  assert.equal(await page.locator(".places-history-stats dd").first().innerText(), "2h 0m");
  await page.getByRole("region", { name: "Timeline", exact: true }).getByRole("button", { name: /Training Studio/ }).click();
  await page.getByText("4m unconfirmed since last update", { exact: false }).waitFor();
  await page.getByRole("region", { name: "Timeline", exact: true }).getByRole("button", { name: /Training Studio/ }).click();
  assert.equal(mapRequests, 0, "Closed History map does not fetch geometry");
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const historyMap = page.getByRole("group", { name: /Private location map/ });
  await historyMap.waitFor();
  assert.ok(await historyMap.locator(".leaflet-container, .leaflet-pane").count());
  assert.ok((await historyMap.boundingBox()).height >= 245);
  const beforeZoom = page.url();
  const viewportResponse = page.waitForResponse(response => response.url().endsWith("/api/places/map") && !!response.request().postDataJSON().bounds, { timeout: 10_000 });
  await historyMap.getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.waitForFunction(() => !!document.querySelector(".places-fix"));
  await viewportResponse;
  assert.equal(page.url(), beforeZoom, "Leaflet zoom controls must not change the app route");
  assert.ok(lastBounds && lastBounds.north > lastBounds.south);
  const zoomedBounds = { ...lastBounds };
  const zoomOutResponse = page.waitForResponse(response => response.url().endsWith("/api/places/map") && !!response.request().postDataJSON().bounds, { timeout: 10_000 });
  await historyMap.getByRole("button", { name: "Zoom out", exact: true }).click();
  await zoomOutResponse;
  assert.equal(page.url(), beforeZoom);
  assert.ok(lastBounds.north - lastBounds.south > zoomedBounds.north - zoomedBounds.south, "Zoom out requests a wider viewport");
  await page.getByRole("button", { name: "Fit map to all locations" }).click();
  await page.getByRole("button", { name: "Expand map", exact: true }).click();
  const expandedMap = page.getByRole("dialog", { name: "Expanded map" });
  await expandedMap.getByRole("group", { name: /Private location map/ }).waitFor();
  await expandedMap.getByRole("button", { name: "Close expanded map" }).click();
  await expandedMap.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Hide map", exact: true }).click();
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-places-history-redesign.png" });
  openVisit = false;
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await page.getByRole("region", { name: "Timeline", exact: true }).getByText(zone.name, { exact: true }).waitFor();
  assert.equal(await page.locator(".places-day-list").getByText(/last seen/).count(), 0);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  assert.equal(await timeline.getByRole("button", { name: "Use location" }).count(), 0);
  assert.equal(await timeline.getByRole("button", { name: "Create zone" }).count(), 0);
  const distribution = page.getByRole("region", { name: "Time distribution", exact: true });
  await distribution.getByRole("button", { name: "Zone", exact: true }).click();
  await distribution.getByText(zone.name, { exact: true }).waitFor();
  await distribution.getByRole("button", { name: "Category", exact: true }).click();
  await distribution.getByText("Training", { exact: true }).waitFor();
  assert.equal(await page.locator("main .places-section details").count(), 0, "Primary History analytics are not accordions");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByText("Location measurements", { exact: true }).click();
  await page.getByRole("button", { name: "Show measurements" }).click();
  const create = page.getByRole("button", { name: "Create zone", exact: true });
  await create.waitFor();
  assert.equal(await create.count(), 1, "Only an unclassified coordinate offers zone creation");
  await create.click();
  await page.getByRole("heading", { name: "New zone" }).waitFor();
  assert.equal(await page.getByLabel("Latitude").inputValue(), String(outside.lat));
  assert.equal(await page.getByLabel("Latitude").isVisible(), false);
  assert.equal(await page.getByRole("slider").getAttribute("aria-valuetext"), "100 meters");
  await page.getByLabel("Name", { exact: true }).fill("Sample zone");
  await page.getByText("Advanced settings", { exact: true }).click();
  await page.getByRole("combobox", { name: "Icon", exact: true }).waitFor({ state: "visible" });
  for (const [category, icon] of Object.entries({ Home:"home", Education:"education", Work:"work", Training:"training", Shopping:"shopping", Leisure:"leisure", Travel:"travel", Custom:"pin", Social:"social" })) {
    await page.getByRole("combobox", { name: "Category", exact: true }).selectOption(category);
    assert.equal(await page.getByRole("combobox", { name: "Icon", exact: true }).inputValue(), icon);
    assert.notEqual(await page.getByLabel("Color", { exact: true }).inputValue(), zone.color);
  }
  await page.getByRole("button", { name: "Save zone" }).click();
  await page.getByText("Zone saved.", { exact: false }).waitFor();
  assert.equal(saved.name, "Sample zone");
  assert.equal(saved.category, "Social");
  assert.equal(saved.icon, "social");
  assert.match(saved.color, /^#[0-9a-f]{6}$/);
  assert.notEqual(saved.color, zone.color);
  await page.getByLabel("Search zones", { exact: true }).fill("nonexistent");
  await page.getByText("No matching zones.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.locator("summary").filter({ hasText: "Categories" }).click();
  page.once("dialog", dialog => dialog.accept("Climbing"));
  await page.getByRole("button", { name: "Actions for Custom" }).click();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByRole("button", { name: "Actions for Climbing" }).waitFor();
  assert.deepEqual(categoryChanges, [["PUT", "Climbing"]]);
  await page.getByLabel("Filter zone category", { exact: true }).selectOption("Home");
  await page.getByText("No matching zones.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("button", { name: "Add zone" }).click();
  assert.equal(await page.getByRole("button", { name: "Save zone" }).isDisabled(), true);
  const search = page.getByRole("combobox", { name: "Location" });
  await search.fill("Sy");
  await search.fill("Synthetic School");
  await page.getByRole("option", { name: /Synthetic School/ }).waitFor();
  assert.deepEqual(searchTerms, ["Synthetic School"]);
  await search.press("ArrowDown");
  await search.press("Enter");
  await page.getByRole("region", { name: "Zone location map" }).locator(".zone-marker").waitFor();
  assert.equal(await page.getByLabel("Name", { exact: true }).inputValue(), publicPlace.name);
  await page.getByText(publicPlace.address, { exact: true }).waitFor();
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-zone-address-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Save zone" }).click();
  await page.getByText("Zone saved.", { exact: false }).waitFor();
  assert.equal(saved.address, publicPlace.address);
  assert.equal(saved.lat, publicPlace.lat);
  assert.equal(saved.radius, 100);
  await page.getByRole("button", { name: "Add zone" }).click();
  await search.fill("unavailable");
  await page.getByText("Address search is unavailable.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Select location on map" }).click();
  await page.getByRole("button", { name: "Use map center" }).click();
  await page.getByRole("region", { name: "Zone location map" }).locator(".zone-marker").waitFor();
  await page.getByRole("button", { name: "Use last known location" }).click();
  assert.equal(await page.getByLabel("Latitude").inputValue(), String(device.lastLocation.lat));
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-places-zones-redesign.png" });
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByText("Connect another device", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Device name").isVisible(), false);
  const devicePanel = page.getByRole("group", { name: "Example iPhone", exact: true });
  assert.equal(await page.locator(".physical-device").count(), 2, "Linked sources form one physical device card");
  assert.equal(await devicePanel.locator(".source-row").count(), 2);
  assert.equal(await devicePanel.getByRole("button", { name: "Rotate password" }).count(), 0);
  await devicePanel.getByRole("button", { name: "Shortcut · " + shortcut.name }).click();
  const sourceDialog = page.getByRole("dialog", { name: "Shortcut · " + shortcut.name });
  await sourceDialog.waitFor();
  assert.equal(await sourceDialog.getByLabel("Location source").inputValue(), "shortcut");
  assert.equal(await sourceDialog.getByLabel("Same physical device").inputValue(), device.id);
  assert.equal(await sourceDialog.getByText("Geofence sync", { exact: true }).count(), 0);
  await sourceDialog.getByRole("button", { name: "Close" }).click();
  await sourceDialog.waitFor({ state: "hidden" });
  await devicePanel.getByRole("button", { name: /Geofences/ }).click();
  const geofenceDialog = page.getByRole("dialog", { name: "Geofences · " + device.name });
  await geofenceDialog.getByText("Sent · awaiting verification", { exact: true }).waitFor();
  await geofenceDialog.getByRole("button", { name: "Sync geofences" }).click();
  await geofenceDialog.getByText("Pending · next report", { exact: true }).waitFor();
  assert.equal(await geofenceDialog.getByRole("button", { name: "Sync geofences" }).isDisabled(), true);
  await geofenceDialog.getByRole("button", { name: "Close" }).click();
  await geofenceDialog.waitFor({ state: "hidden" });
  await devicePanel.getByRole("button", { name: "OwnTracks · " + device.name }).click();
  const owntracksDialog = page.getByRole("dialog", { name: "OwnTracks · " + device.name });
  await owntracksDialog.getByRole("button", { name: "Disconnect source" }).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await owntracksDialog.getByRole("button", { name: "Rotate password" }).click();
  const rotated = page.getByRole("dialog", { name: "New password · " + device.name });
  await rotated.waitFor();
  assert.equal(await rotated.getByLabel("Password", { exact: true }).inputValue(), "rotated-password");
  assert.equal(await page.getByLabel("Device name").count(), 0, "Rotating does not open the add device form");
  await rotated.getByRole("button", { name: "Close" }).click();
  await rotated.waitFor({ state: "hidden" });
  await devicePanel.getByRole("button", { name: "Add location source" }).click();
  const addSource = page.getByRole("dialog", { name: "Add source · " + device.name });
  await addSource.waitFor();
  assert.equal(await addSource.getByLabel("Device name").inputValue(), device.name + " Shortcut");
  await addSource.getByRole("button", { name: "Close" }).click();
  await addSource.waitFor({ state: "hidden" });
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-places-settings-redesign.png" });
  await page.getByText("Connect another device", { exact: true }).click();
  await page.getByLabel("Device name").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await page.locator("html").evaluate(el => getComputedStyle(el).filter), "none",
    "Loading Places must not invert the app shell");
  await page.getByLabel("Device name").fill("Second iPhone");
  await page.getByLabel("Tracker ID").fill("IP");
  await page.getByRole("button", { name: "Connect device", exact: true }).click();
  await page.getByRole("heading", { name: "Set up Example iPhone" }).waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download owntracks.otrc" }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "owntracks.otrc");
  assert.deepEqual(JSON.parse(await readFile(await file.path(), "utf8")), configuration);
  await page.getByRole("dialog", { name: "Set up Example iPhone" }).getByRole("button", { name: "Close" }).click();
  await page.getByRole("dialog", { name: "Set up Example iPhone" }).waitFor({ state: "hidden" });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByText("Visit reconstruction", { exact: true }).click();
  await page.getByLabel("Maximum GPS gap (minutes)").fill("720");
  await page.getByLabel("Current-place freshness (minutes)").fill("90");
  await page.getByLabel("Maximum geofence stay (hours)").fill("18");
  await page.getByRole("button", { name: "Save reconstruction", exact: true }).click();
  await page.getByText("Settings saved.", { exact: true }).waitFor();
  assert.deepEqual(config.settings.reconstruction, { bridgeMinutes: 720, ongoingMinutes: 90, geofenceHours: 18 });
  await page.getByText("Street map", { exact: true }).click();
  await page.getByLabel("Show OpenStreetMap streets").check();
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByText("Settings saved.", { exact: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("heading", { name: "Training Studio" }).waitFor();
  const desktopOverview = page.locator(".places-overview-layout");
  assert.ok((await desktopOverview.boundingBox()).width > 900, "Places uses the full desktop workspace");
  const columns = await desktopOverview.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  assert.equal(columns, 2, "Desktop Overview has two columns");
  const desktopMap = desktopOverview.getByRole("group", { name: /Private location map/ });
  const pin = desktopMap.locator(".places-zone-pin").first();
  await pin.waitFor();
  const originalZoneColor = await pin.evaluate(el => getComputedStyle(el).backgroundColor);
  const fix = desktopMap.locator(".places-fix").first();
  await fix.waitFor();
  assert.equal(await fix.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(111, 159, 231)");
  const pinBox = await pin.boundingBox(), glyphBox = await pin.locator("svg").boundingBox();
  assert.ok(Math.abs(pinBox.x + pinBox.width / 2 - glyphBox.x - glyphBox.width / 2) <= 0.5, "Zone icon is horizontally centered");
  assert.ok(Math.abs(pinBox.y + pinBox.height / 2 - glyphBox.y - glyphBox.height / 2) <= 0.5, "Zone icon is vertically centered");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const mapBox = await desktopMap.boundingBox();
  const beforeWheel = await desktopMap.locator(".leaflet-control-scale-line").innerText();
  await page.mouse.move(mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height / 2);
  await page.mouse.wheel(0, -240);
  await page.waitForFunction(previous => document.querySelector(".leaflet-control-scale-line")?.textContent !== previous, beforeWheel);
  await page.getByRole("button", { name: "Fit map to all locations" }).click();
  const attribution = page.locator(".leaflet-control-attribution");
  const copyrightLink = attribution.getByRole("link", { name: "OpenStreetMap contributors", exact: true });
  await copyrightLink.waitFor();
  assert.equal(await copyrightLink.getAttribute("href"), "https://www.openstreetmap.org/copyright");
  assert.match(await attribution.innerText(), /©\s*OpenStreetMap contributors/);
  await page.waitForFunction(() => [...document.querySelectorAll(".private-street-layer img")].some(img => img.complete && img.naturalWidth > 0));
  assert.ok(tileRequests > 0);
  const tileFilter = () => page.locator(".private-street-layer").evaluate(el => getComputedStyle(el).filter);
  assert.match(await tileFilter(), /^invert\(/);
  assert.equal(await page.locator("html").evaluate(el => getComputedStyle(el).filter), "none");
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-places-desktop.png", fullPage: true });
  await page.evaluate(() => {
    localStorage.setItem("dacho-theme", "light");
    window.dispatchEvent(new StorageEvent("storage", { key: "dacho-theme" }));
  });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  assert.equal(await tileFilter(), "none");
  assert.equal(await fix.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(181, 52, 42)");
  assert.equal(await pin.evaluate(el => getComputedStyle(el).backgroundColor), originalZoneColor, "Zone category color is independent of the theme accent");
  await page.getByRole("link", { name: "History", exact: true }).first().click();
  await page.locator(".places-history-layout").waitFor();
  // Wait for desktop layout after navigation; visibility alone does not guarantee settled styles.
  await page.waitForFunction(() => {
    const el = document.querySelector(".places-history-layout");
    return el && getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length === 2;
  });
  assert.equal(await page.locator(".places-history-layout").evaluate(el => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length), 2);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.locator(".places-settings-layout").waitFor();
  assert.equal(await page.locator(".places-settings-layout").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 2);
  config.zones = [
    { ...zone, id: "unused-z", name: "Zulu", sync: false },
    { ...zone, id: "unused-a", name: "Alpha", sync: false },
    zone,
    { ...zone, id: "frequent", name: "Most visited", sync: false },
  ];
  await page.getByRole("link", { name: "Zones", exact: true }).click();
  await page.locator(".places-zones-layout").waitFor();
  await page.waitForFunction(() => document.querySelector(".places-zones-layout .places-row-list li button")?.getAttribute("aria-label") === "Edit Most visited");
  assert.deepEqual(await page.locator(".places-zones-layout .places-row-list li button").evaluateAll(rows => rows.map(row => row.getAttribute("aria-label"))),
    ["Edit Most visited", "Edit Training Studio", "Edit Alpha", "Edit Zulu"]);
  assert.equal(await page.locator(".places-zones-layout").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 2);
  await page.getByRole("button", { name: "Add zone" }).click();
  await search.fill("Synthetic School");
  await page.getByRole("option", { name: /Synthetic School/ }).click();
  const marker = page.locator(".zone-map .zone-marker");
  await marker.waitFor();
  await page.locator(".zone-map .private-street-layer img").first().waitFor();
  const box = await marker.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await page.getByLabel("Longitude").inputValue(), String(publicPlace.lon));
  await page.getByText(publicPlace.address, { exact: true }).waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Save zone" }).click();
  await page.getByText("Zone saved.", { exact: false }).waitFor();
  assert.equal(saved.address, null);
  if (process.env.PLACES_SCREENSHOTS) await page.screenshot({ path: "/tmp/dacho-zone-address-desktop.png", fullPage: true });
  assert.deepEqual(unexpected, []);
} finally {
  await browser.close();
}
