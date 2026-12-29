import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  deviceScaleFactor: 2, locale: "en-GB" });
const unexpected = [];
page.on("pageerror", error => unexpected.push(error.message));
page.on("request", request => { if (!request.url().startsWith(base) && !request.url().startsWith("blob:")) unexpected.push(request.url()); });

const minute = 60_000, today = "2026-04-15", yesterday = "2026-04-14", monday = "2026-04-13";
const at = (day, clock) => Date.parse(`${day}T${clock}:00+02:00`);
const zones = [["home", "Garden Flat", "Home", "#769bc9", "home"], ["work", "Example Office", "Work", "#db9945", "work"],
  ["shop", "Corner Market", "Shopping", "#a4ad46", "shopping"], ["lake", "Mountain Lake", "Leisure", "#279ec0", "leisure"]]
  .map(([id, name, category, color, icon], index) => ({ id, name, category, color, icon, lat: 48 + index / 10, lon: 14,
    radius: 100, notes: "", enabled: true, sync: false }));
const visit = (zoneId, start, end, extra) => ({ kind: "visit", zoneId, start, end, deviceId: "phone", method: "confirmed", reconstructed: 0, ...extra });
const travel = (from, to, start, end, extra) => ({ kind: "travel", from, to, start, end, areas: [], legs: [], ...extra });
const bar = (day, ...parts) => parts.map(([from, to, type, zoneId]) => ({ start: at(day, from),
  end: to === "24:00" ? at(day, "00:00") + 1440 * minute : at(day, to), type, zoneId }));
const totals = (segments) => Object.fromEntries([["places", "place"], ["likely", "likely"], ["stops", "stop"], ["travel", "travel"], ["unclear", "unclear"]]
  .map(([key, type]) => [key, segments.filter(x => x.type === type).reduce((sum, x) => sum + x.end - x.start, 0)]));
const makeDay = (day, segments, carry, items) => ({ day, start: at(day, "00:00"), end: at(day, "00:00") + 1440 * minute,
  totals: totals(segments), bar: segments, carry, items });
const now = at(today, "13:30"), lastSeen = at(today, "13:20");
const night = visit("home", at(yesterday, "19:10"), at(today, "07:45"));
const days = [
  makeDay(today, [...bar(today, ["00:00", "07:45", "place", "home"], ["07:45", "08:05", "travel"], ["08:05", "12:10", "place", "work"],
    ["12:10", "12:18", "travel"], ["12:18", "13:20", "place", "shop"], ["13:20", "13:30", "pending", "shop"])], night, [
    visit("shop", at(today, "12:18"), lastSeen, { open: true, method: "inferred" }),
    travel("work", "shop", at(today, "12:10"), at(today, "12:18")),
    visit("work", at(today, "08:05"), at(today, "12:10")),
    travel("home", "work", at(today, "07:45"), at(today, "08:05"))]),
  makeDay(yesterday, bar(yesterday, ["00:00", "06:10", "place", "home"], ["06:10", "07:55", "travel"], ["07:55", "13:30", "place", "lake"],
    ["13:30", "14:50", "unclear"], ["14:50", "15:20", "stop"], ["15:20", "16:00", "place", "home"], ["16:00", "18:30", "unclear"],
    ["18:30", "18:45", "travel"], ["18:45", "24:00", "place", "home"]), visit("home", at(monday, "18:00"), at(yesterday, "06:10")), [
    night,
    travel("home", "home", at(yesterday, "18:45"), at(yesterday, "19:05"), { areas: ["Northtown"] }),
    { kind: "unclear", start: at(yesterday, "16:00"), end: at(yesterday, "18:45"), before: "home", after: "home", whole: true, samples: 1 },
    visit("home", at(yesterday, "15:20"), at(yesterday, "16:00")),
    { kind: "stop", start: at(yesterday, "14:50"), end: at(yesterday, "15:20"), area: "Riverside" },
    { kind: "unclear", start: at(yesterday, "13:30"), end: at(yesterday, "14:50"), before: "lake", whole: true, samples: 0 },
    visit("lake", at(yesterday, "07:55"), at(yesterday, "13:30"), { reconstructed: 90 * minute, method: "inferred" }),
    travel("home", "lake", at(yesterday, "06:10"), at(yesterday, "07:55"), { areas: ["Northtown", "Middletown", "Riverside", "Lakeside"], approximate: true,
      legs: [{ type: "movement", start: at(yesterday, "06:10"), end: at(yesterday, "06:50"), area: "Northtown", destination: "Middletown" },
        { type: "unclassified", start: at(yesterday, "06:50"), end: at(yesterday, "06:55"), area: "Middletown" },
        { type: "movement", start: at(yesterday, "06:55"), end: at(yesterday, "07:55"), area: "Middletown", destination: "Lakeside", reconstructed: true }] })]),
  makeDay(monday, bar(monday, ["00:00", "24:00", "place", "home"]), null, [visit("home", at(monday, "00:00"), at(yesterday, "06:10"))]),
];
const analysis = (from) => {
  const shown = days.filter(x => x.day >= from), sum = (key) => shown.reduce((total, x) => total + x.totals[key], 0);
  const open = { ...visit("shop", at(today, "12:18"), lastSeen, { method: "inferred" }), open: true };
  const all = { known: sum("places"), movement: sum("travel"), unknown: sum("unclear") + 10 * minute, unclassified: sum("stops"), uncertain: 0 };
  return { timezone: "Europe/Vienna", from, to: today, today, start: at(from, "00:00"), end: now, calendarEnd: at(today, "00:00") + 1440 * minute,
    current: open, lastPlace: open, sampleCount: 90, totals: all, byZone: [],
    byCategory: [{ name: "Home", duration: all.known * 0.7 }, { name: "Leisure", duration: all.known * 0.2 }, { name: "Work", duration: all.known * 0.1 }],
    mobility: { observedMeters: 900, legCount: 4, tripCount: 4, travelDuration: sum("travel"), commuteDuration: 0, pairs: [] },
    spans: [...shown].reverse().flatMap(x => x.bar).map(x => ({ start: x.start, end: x.end, zoneId: x.type === "place" ? x.zoneId : undefined,
      type: { place: "known", travel: "movement", stop: "unclassified", unclear: "unknown", pending: "unknown" }[x.type] })),
    periods: { count: weak ? 0 : 9, weeks: [], months: [], weekdayAverage: null, weekendAverage: null,
      daily: shown.map(x => ({ day: x.day, known: x.totals.places, movement: x.totals.travel, unknown: x.totals.unclear, unclassified: 0, uncertain: 0 })) } };
};
/** Today when the phone only sent rough locations since the evening before. */
const evening = visit("home", at(yesterday, "15:00"), at(yesterday, "16:40"));
const weakDays = {
  fits: makeDay(today, bar(today, ["00:00", "13:20", "likely", "home"], ["13:20", "13:30", "pending", "home"]),
    { kind: "likely", zoneId: "home", start: evening.end, end: lastSeen, samples: 11, open: true }, []),
  elsewhere: makeDay(today, bar(today, ["00:00", "13:30", "unclear"]),
    { kind: "unclear", start: evening.end, end: now, before: "home", whole: true, latest: true, samples: 11 }, []),
};
const weakAnalysis = (likely) => ({ ...analysis(today), current: null, lastPlace: evening, sampleCount: 11, byCategory: [],
  likelyDuration: likely ? lastSeen - at(today, "00:00") : 0,
  totals: { known: 0, movement: 0, unknown: 10 * minute, unclassified: 0, uncertain: lastSeen - at(today, "00:00") },
  spans: [{ start: at(today, "00:00"), end: lastSeen, type: "uncertain", sampleCount: 11, ...(likely && { likelyZoneId: "home" }) },
    { start: lastSeen, end: now, type: "unknown" }] });
let weak = null;
const requests = [];
await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "mock", name: "Synthetic user", role: "user" } } }));
await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { places: true } } }));
await page.route("**/api/places/**", route => {
  const { pathname, searchParams } = new URL(route.request().url());
  const reply = (json) => route.fulfill({ json });
  if (pathname.endsWith("/config")) return reply({ settings: { timezone: "Europe/Vienna", retentionDays: 180, streetMap: false }, today, zones,
    categories: ["Home", "Work", "Shopping", "Leisure"], trainingAvailable: false,
    devices: [{ id: "phone", name: "Example phone", tracker: "EP", sourceKind: "owntracks", linkedDeviceId: null, status: "Reporting", lastLocation: null }] });
  if (pathname.endsWith("/history")) return reply(weak ? weakAnalysis(weak === "fits") : analysis(searchParams.get("from")));
  if (pathname.endsWith("/days")) {
    requests.push(searchParams);
    const offset = Number(searchParams.get("offset") ?? 0);
    if (weak) return reply({ timezone: "Europe/Vienna", today, filtered: false, days: [weakDays[weak]], next: null });
    if (searchParams.get("zone")) return reply({ timezone: "Europe/Vienna", today, filtered: true, days: [], next: null });
    const shown = days.filter(x => x.day >= searchParams.get("from")).slice(offset, offset + 2);
    return reply({ timezone: "Europe/Vienna", today, filtered: false, days: shown, next: searchParams.get("from") === monday && !offset ? 2 : null });
  }
  return route.fulfill({ status: 404, json: {} });
});
const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const shot = async (name) => {
  if (!process.env.PLACES_SCREENSHOTS) return;
  // A viewport as tall as the page keeps the fixed bars out of the content.
  const size = page.viewportSize();
  await page.setViewportSize({ ...size, height: await page.evaluate(() => document.documentElement.scrollHeight) });
  await page.screenshot({ path: `${process.env.PLACES_SCREENSHOTS}/history-${name}.png` });
  await page.setViewportSize(size);
};
try {
  await page.goto(base + "/places#history");
  const list = page.getByRole("region", { name: "Timeline", exact: true });
  // One day: the controls already show its totals and bar, so the list has neither.
  await list.getByRole("button", { name: /Corner Market/ }).waitFor();
  assert.equal(await list.locator(".places-day-bar").count(), 0);
  assert.equal(await page.locator(".places-history-stats dd").nth(1).innerText(), "28m", "The travel total covers the travel in the list");
  assert.deepEqual((await list.locator(".places-day-list > li").allInnerTexts()).map(x => x.replace(/\s*\n\s*/g, " | ")), [
    "12:18 | Corner Market | Shopping · 1h 2m, last seen 13:20", "8m travel", "08:05 | Example Office | Work · 4h 5m",
    "20m travel", "Overnight at Garden Flat, until 07:45"]);
  await list.getByRole("button", { name: /Corner Market/ }).click();
  await list.getByText("10m unconfirmed since last update", { exact: false }).waitFor();
  await list.getByText("Estimated from received locations · Example phone").waitFor();
  assert.ok(await noOverflow());
  await shot("day");

  await page.getByRole("button", { name: "Week", exact: true }).click();
  await list.getByRole("heading", { name: "Tuesday 14 April" }).waitFor();
  assert.deepEqual(await list.locator("h3").allInnerTexts(), ["Today, 15 April", "Tuesday 14 April"]);
  assert.equal(await list.getByText("Corner Market", { exact: true }).count(), 1);
  const tuesday = list.getByRole("article", { name: "Tuesday 14 April" });
  await tuesday.getByText("At places 17h 40m · Elsewhere 30m · Travel 2h 0m · Unclear 3h 50m").waitFor();
  assert.deepEqual((await tuesday.locator(".places-day-list > li").allInnerTexts()).map(x => x.replace(/\s*\n\s*/g, " | ")), [
    "19:10 | Garden Flat | Home · 12h 35m, until Wed 07:45", "20m out in Northtown",
    "16:00 | Unclear · 2h 45m | At Garden Flat before and after", "15:20 | Garden Flat | Home · 40m",
    "14:50 | Unnamed place in Riverside | 30m", "13:30 | Unclear · 1h 20m | After Mountain Lake",
    "07:55 | Mountain Lake | Leisure · about 5h 35m",
    "06:10 | Garden Flat → Mountain Lake | 1h 45m · approximate · via Middletown, Riverside", "Overnight at Garden Flat, until 06:10"]);
  const segments = tuesday.locator(".places-day-bar i");
  assert.equal(await segments.count(), 9);
  const barBox = await tuesday.locator(".places-day-bar").boundingBox(), drive = await segments.nth(1).boundingBox();
  assert.ok(Math.abs((drive.x - barBox.x) / barBox.width - 370 / 1440) < 0.01, "Segments sit at their time of day");
  const journey = tuesday.getByRole("button", { name: /Mountain Lake.*approximate/ });
  assert.equal(await journey.getAttribute("aria-expanded"), "false");
  assert.equal(await tuesday.getByText("Northtown → Middletown", { exact: false }).count(), 0);
  await journey.click();
  await tuesday.getByText("Northtown → Middletown · 40m").waitFor();
  await tuesday.getByText("Middletown → Lakeside · 1h 0m, filled in").waitFor();
  assert.ok((await journey.boundingBox()).height >= 44);
  assert.ok(await noOverflow());
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok(await noOverflow(), "Days fit a narrow phone");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("week");
  await page.getByRole("button", { name: "Load earlier days" }).click();
  await list.getByRole("heading", { name: "Monday 13 April" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Load earlier days" }).count(), 0);
  assert.equal(requests.at(-1).get("offset"), "2");
  assert.equal(await list.locator("h3").count(), 3);
  await list.getByText("Home · 30h 10m, until Tue 06:10").waitFor();

  await page.setViewportSize({ width: 1280, height: 900 });
  assert.ok(await noOverflow());
  await shot("desktop");
  await page.getByRole("button", { name: "History filters" }).click();
  await page.locator("#places-history-filters").getByRole("combobox", { name: /^Zone/ }).selectOption("lake");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page.getByText("No matching visits in this range.").waitFor();

  // Rough locations still say something: where someone probably is, or the last known place.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [kind, line] of [["fits", "Probably still at Garden Flat, last location 13:20"],
    ["elsewhere", /^Last at Garden Flat until Tue 16:40\. Since then: 11 locations received, not enough to tell/]]) {
    weak = kind;
    await page.goto("about:blank");
    await page.goto(base + "/places#history");
    await list.getByText(line).waitFor();
    assert.equal(await page.getByText("No location data", { exact: false }).count(), 0);
    assert.equal(await page.getByText("13h 20m probably").count(), kind === "fits" ? 1 : 0);
    assert.equal(await page.getByRole("button", { name: /^Probably at Garden Flat/ }).count(), kind === "fits" ? 1 : 0);
    assert.ok(await noOverflow());
    await shot("weak-" + kind);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok(await noOverflow());
  assert.deepEqual(unexpected, []);
} finally { await browser.close(); }
