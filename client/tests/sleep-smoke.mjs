import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const shots = process.env.SLEEP_SCREENSHOTS;
const today = "2026-02-10";
const night = (day, bedtime, wake, minutes, confirmed = null) =>
  ({ day, estimate: { bedtime, wake, minutes }, confirmed });
const earlier = [
  night("2026-02-09", "23:12", "06:58", 466, { bedtime: "23:30", wake: "06:58", minutes: 448, quality: 4 }),
  night("2026-02-08", "00:41", "09:05", 504),
];
let overview, saved, failSave;
function reset(first, check = true) {
  overview = {
    timezone: "Europe/Vienna", day: today, check,
    lastSignal: { at: "2026-02-10T06:15:00.000Z", kind: "alarm" },
    nights: first ? [first, ...earlier] : earlier,
  };
  saved = [];
  failSave = false;
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1,
    locale: "en-GB", timezoneId: "Europe/Vienna", serviceWorkers: "block",
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-02-10T07:00:00Z"));
  const fixtures = {
    "/auth/get-session": { user: { id: "owner", name: "Fixture", role: "user" }, session: { id: "fixture", userId: "owner" } },
    "/api/account/access": { user: { id: "owner", name: "Fixture", role: "user" }, modules: { boostcamp: true } },
    "/api/training/analytics": { connected: false, program: { days: [] }, sessions: [] },
    "/api/training/occupancy": { studios: [], studio: null, bedtime: null },
    "/api/training/sports/place-suggestions": { items: [] },
    "/api/activity/history": { connected: false, days: [] },
    "/api/goals/overview": { goals: [], milestones: [], exercises: [], types: [] },
  };
  await page.route("**/*", route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/activity/sleep") return route.fulfill({ json: overview });
    if (path.startsWith("/api/activity/sleep/nights/")) {
      if (failSave) return route.fulfill({ status: 400, json: { error: "The wake-up time is still in the future." } });
      const day = path.split("/").at(-1), input = request.postDataJSON();
      saved.push({ day, ...input });
      const item = overview.nights.find(entry => entry.day === day);
      item.confirmed = { ...input, minutes: 400 };
      if (day === today) overview.check = false;
      return route.fulfill({ json: { day } });
    }
    if (path === "/api/activity/keys") return route.fulfill({ status: 201, json: { id: "fixture", name: "Sleep", token: "dacho_activity_fixture" } });
    if (path in fixtures) return route.fulfill({ json: fixtures[path] });
    if (/^\/(api|auth)\//.test(path)) return route.fulfill({ status: 404, json: { error: "Fixture not found" } });
    return route.continue();
  });
  const card = page.locator('[data-home-card="sleep"]');
  const fits = async name => {
    const [content, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(content <= viewport, name + " overflows: " + content + " > " + viewport);
  };
  const shot = (name, target = page) => shots && target.screenshot({ path: shots + "/" + name + ".png" });

  // One tap accepts the estimate; the card then leaves Home.
  reset(night(today, "23:41", "07:15", 454));
  await page.goto(base + "/home");
  await card.getByRole("button", { name: "Looks right" }).waitFor();
  assert.equal(await page.locator("[data-home-card]").first().getAttribute("data-home-card"), "sleep", "the morning check comes first");
  assert.equal(await card.getByLabel("Asleep").inputValue(), "23:41");
  assert.equal(await card.getByLabel("Awake").inputValue(), "07:15");
  assert.match(await card.innerText(), /estimated[\s\S]*7h 34m/);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await fits("Sleep card at " + width);
    assert.ok(await card.locator(".home-card").evaluate(el => el.scrollWidth <= el.clientWidth + 1), "card content fits at " + width);
    await shot("home-" + width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await card.getByRole("button", { name: "Looks right" }).click();
  await card.waitFor({ state: "detached" });
  assert.deepEqual(saved, [{ day: today, bedtime: "23:41", wake: "07:15", quality: null }]);

  // Corrected times and a rating are sent together, and a failure keeps them.
  reset(night(today, "23:41", "07:15", 454));
  failSave = true;
  await page.reload();
  await card.getByLabel("Asleep").fill("00:10");
  await card.getByLabel("Asleep").blur();
  await card.getByRole("button", { name: "Good", exact: true }).click();
  assert.match(await card.innerText(), /7h 5m/);
  await card.getByRole("button", { name: "Confirm" }).click();
  await card.getByRole("alert").waitFor();
  assert.equal(await card.getByLabel("Asleep").inputValue(), "00:10");
  failSave = false;
  await card.getByRole("button", { name: "Confirm" }).click();
  await card.waitFor({ state: "detached" });
  assert.deepEqual(saved, [{ day: today, bedtime: "00:10", wake: "07:15", quality: 4 }]);

  // A missing side is asked for instead of being invented.
  reset(night(today, "23:41", null, null));
  await page.reload();
  await card.getByText("Add when you woke up.").waitFor();
  assert.equal(await card.locator("button[type=submit]").isDisabled(), true);
  await card.getByLabel("Awake").fill("07:30");
  await card.getByLabel("Awake").blur();
  assert.equal(await card.locator("button[type=submit]").isDisabled(), false);

  // Nothing to ask: Home stays unchanged, while Customize still offers the card.
  reset(null, false);
  await page.reload();
  await page.locator('[data-home-card="training"]').waitFor();
  assert.equal(await card.count(), 0);
  await page.getByRole("button", { name: "Customize", exact: false }).first().click();
  await card.waitFor();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await card.waitFor({ state: "detached" });

  // Settings lead through setup and keep missed nights editable.
  overview = { ...overview, lastSignal: null, nights: [] };
  await page.goto(base + "/more?settings=sleep");
  await page.getByText("Setup needed").waitFor();
  await page.getByRole("button", { name: "Create setup code" }).click();
  // The prepared Shortcuts split this code into an address and a key.
  assert.match(await page.getByLabel("Setup code").inputValue(), /^https?:\/\/[^|]+\/api\/activity\/sleep\/signals\|dacho_activity_fixture$/);
  for (const event of ["closed", "opened", "alarm"])
    assert.match(await page.getByRole("link", { name: "Sleep " + event }).getAttribute("href"), new RegExp("/api/activity-shortcuts/sleep/" + event + "$"));
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await fits("Sleep setup at " + width);
    if (shots) await page.screenshot({ path: shots + "/setup-" + width + ".png", fullPage: true });
  }
  reset(night(today, "23:41", "07:15", 454));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByText("Receiving signals").waitFor();
  await page.getByRole("link", { name: "View your sleep" }).click();

  // The Sleep page: averages from confirmed nights, one bar per known night.
  const row = text => page.locator(".sleep-night").filter({ hasText: text });
  await row("8 Feb").waitFor();
  assert.equal(await page.getByRole("navigation", { name: "Activity" }).getByRole("link", { name: "Sleep" }).getAttribute("aria-current"), "location");
  assert.match(await page.locator(".sleep-stats").innerText(), /7h 28m[\s\S]*1 of 3 nights confirmed[\s\S]*23:30[\s\S]*06:58[\s\S]*4 \/ 5/);
  assert.equal(await page.locator(".sleep-night .sleep-bar").count(), 3);
  assert.equal(await page.locator(".sleep-night .sleep-bar.sleep-estimated").count(), 2);
  await row("8 Feb").locator("summary").click();
  await row("8 Feb").getByRole("button", { name: "Looks right" }).click();
  await page.getByText("2 of 3 nights confirmed").waitFor();
  assert.deepEqual(saved, [{ day: "2026-02-08", bedtime: "00:41", wake: "09:05", quality: null }]);

  // A longer history adds older nights and weekly averages.
  overview.nights = Array.from({ length: 60 }, (_, index) => {
    const day = new Date(Date.parse(today) - index * 86400000).toISOString().slice(0, 10);
    const minute = String((index * 17) % 60).padStart(2, "0"), minutes = 420 + (index * 23) % 90;
    const bedtime = (index % 5 ? "23:" : "00:") + minute;
    const wakeAt = ((index % 5 ? 23 : 24) * 60 + Number(minute) + minutes) % 1440;
    const wake = String(Math.floor(wakeAt / 60)).padStart(2, "0") + ":" + String(wakeAt % 60).padStart(2, "0");
    const item = night(day, bedtime, wake, minutes, index && index % 6 ? { bedtime, wake, minutes, quality: 1 + index % 5 } : null);
    return item;
  }).filter((_, index) => index !== 4);
  await page.reload();
  await page.getByRole("heading", { name: "Average sleep by week" }).waitFor();
  assert.equal(await page.locator(".sleep-night").count(), 14);
  assert.match(await row("6 Feb").innerText(), /No times/);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await fits("Sleep page at " + width);
    if (shots) await page.screenshot({ path: shots + "/sleep-" + width + ".png", fullPage: true });
  }
  await page.getByRole("button", { name: "Show older nights" }).click();
  assert.equal(await page.locator(".sleep-night").count(), 30);
  await page.getByLabel("Sleep period").selectOption("7");
  assert.equal(await page.locator(".sleep-night").count(), 7);

  overview = { ...overview, lastSignal: null, nights: [] };
  await page.reload();
  await page.getByRole("link", { name: "Set up your iPhone" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Sleep confirmation and setup passed.");
} finally {
  await browser.close();
}
