import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const ids = ["VITD", "EPADHA", "FE", "NA", "MN", "K", "CA", "MG", "P", "ZN", "VITC", "FOL", "BIOT", "CR"];
const nutrient = (id, index) => ({ id, name: "Fixture " + id, unit: id === "VITD" ? "µg" : "mg", amount: 100 + index, coveragePercent: 100,
  target: 100, limit: null, guideline: null, status: "ok", rated: true, note: null, limitNote: null, url: "https://example.com/reference", limitUrl: null,
  limitSource: null, text: "Most from Fixture oats and Fixture milk.", fact: "A fixed fact.",
  weeks: [null, 90, 0, 110, 100].map((amount, i) => ({ start: `2026-01-${String(1 + i * 7).padStart(2, "0")}`, end: `2026-01-${String(7 + i * 7).padStart(2, "0")}`, days: amount === null ? 0 : 7, amount })),
  sources: [{ foodId: "a", name: "Fixture oats", percent: 60 }, { foodId: "b", name: "Fixture milk", percent: 30 }], otherPercent: 10 });
const nutrients = ids.map(nutrient);
Object.assign(nutrients[0], { amount: 2, target: 20, limit: 100, limitSource: "EFSA", coveragePercent: 90, status: "low", text: "Top source: Fixture oats (60%). No fish logged." });
Object.assign(nutrients[1], { amount: 50, target: 250, status: "low" });
Object.assign(nutrients[3], { amount: 2600, target: null, guideline: 2400, status: "above", text: "108% of the guideline. Most from Fixture oats." });
Object.assign(nutrients[13], { target: null, status: null, rated: false, text: "" });
const profile = { source: "dge", sourceName: "DGE/ÖGE", birthDate: "2000-02-02", sex: "male", group: { from: 25, to: 50 } };
const view = { period: 30, start: "2026-01-05", end: "2026-02-03", referenceRelease: "4.0", profile, completeDays: 28, loggedDays: 29, linkedFoods: 2, rated: 13, covered: 10, nutrients,
  unrated: [{ id: null, name: "Selenium", reason: "Missing in the food reference" }, { id: "CR", name: "Fixture CR", reason: "No target in this profile" }],
  portions: [{ code: "S", name: "Salmon", label: "150 g", adds: { VITD: 7, EPADHA: 2800 } }] };
const sources = [["dge", "DGE/ÖGE", [15, 19, 25, 51, 65]], ["efsa", "EFSA", [15, 18, 25]], ["nasem", "NASEM", [14, 19, 31, 51, 71]]]
  .map(([id, name, groups]) => ({ id, name, groups }));

const browser = await chromium.launch();
async function open(path, width, state = {}, height = 800) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const requests = [];
  let settings = { source: "dge", sourceName: "DGE/ÖGE", birthDate: null, sex: null, group: null, today: "2026-02-04", sources };
  await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "user", role: "user", name: "Tester" } } }));
  await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { nutrition: true } } }));
  await page.route("**/api/account/profile", route => route.fulfill({ json: { name: "Tester", email: "tester@example.test", image: null, modules: { nutrition: true } } }));
  await page.route("**/api/account/personal-details", route => {
    if (route.request().method() === "PUT") {
      requests.push(route.request().postDataJSON());
      settings = { ...settings, ...route.request().postDataJSON() };
    }
    return route.fulfill({ json: { birthDate: settings.birthDate, sex: settings.sex } });
  });
  await page.route("**/api/nutrition/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/goals")) return route.fulfill({ json: { kcal: 2500, protein: 150, carbs: 300, fat: 80 } });
    if (url.pathname.endsWith("/nutrient-profile")) {
      if (route.request().method() === "PUT") {
        requests.push(route.request().postDataJSON());
        settings = { ...settings, ...route.request().postDataJSON() };
      }
      return route.fulfill({ json: settings });
    }
    if (url.pathname.endsWith("/nutrients")) {
      requests.push(url.search);
      if (state.fail) return route.fulfill({ status: 500, json: { error: "Fixture failure" } });
      return route.fulfill({ json: { ...view, period: Number(url.searchParams.get("days")), ...state.view } });
    }
    return route.fulfill({ json: url.pathname.endsWith("/history") ? { days: [] } : { foods: [] } });
  });
  await page.goto(base + path, { waitUntil: "networkidle" });
  return { page, requests, errors };
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

try {
  for (const width of [320, 390]) {
    const { page, requests, errors } = await open("/nutrition#nutrients", width, {}, 640);
    assert.deepEqual(await page.getByRole("navigation", { name: "Nutrition", exact: true }).getByRole("link").allTextContents(), ["Today", "Meals", "History", "Nutrients", "Foods"]);
    await page.getByRole("heading", { name: "10 of 13 covered" }).waitFor();
    assert.equal(await overflow(page), 0);
    const attention = page.getByRole("region", { name: "Worth a look" });
    assert.match(await attention.getByRole("button").first().innerText(), /Fixture VITD\s+Low\s+≥ 2 µg a day\s+target 20 µg/);
    assert.match(await attention.getByRole("button").last().innerText(), /Above guideline/);
    const all = page.getByRole("button", { name: "Show all 10" });
    assert.equal(await all.getAttribute("aria-expanded"), "false");
    await all.click();
    const row = page.getByRole("region", { name: "Covered" }).getByRole("button", { name: /Fixture BIOT/ });
    await row.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => scrollY);
    assert.ok(before > 100, "the list has to be scrolled for this check");
    await row.click();
    await page.getByRole("heading", { name: "Fixture BIOT" }).waitFor();
    assert.equal(new URL(page.url()).hash, "#nutrients:BIOT");
    await page.waitForFunction(() => scrollY === 0);
    assert.equal(await page.getByRole("heading", { name: "What would change it?" }).count(), 0);
    await page.getByRole("button", { name: "Nutrients", exact: true }).click();
    await page.getByRole("heading", { name: "10 of 13 covered" }).waitFor();
    await page.waitForFunction(top => Math.abs(scrollY - top) < 3, before);
    await page.goForward();
    await page.getByRole("heading", { name: "Fixture BIOT" }).waitFor();
    await page.goBack();
    await page.waitForFunction(top => Math.abs(scrollY - top) < 3, before);
    await page.getByRole("button", { name: "Last 90 days" }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Last 90 days"]').getAttribute("aria-pressed") === "true");
    assert.deepEqual([requests[0], requests.at(-1)], ["?days=30", "?days=90"]);
    assert.deepEqual(errors, []);
    await page.close();
  }
  {
    const { page } = await open("/nutrition#nutrients:VITD", 390);
    await page.getByRole("heading", { name: "Fixture VITD" }).waitFor();
    assert.equal(await page.locator(".page-tabs [aria-current]").innerText(), "Nutrients");
    const plan = page.getByRole("region", { name: "What would change it?" });
    await plan.getByText(/^3 of 20 µg$/).waitFor();
    await plan.getByText(/^450 of 250 mg$/).waitFor();
    await plan.getByRole("button", { name: "One more portion of Salmon" }).click();
    await plan.getByText(/^4 of 20 µg$/).waitFor();
    for (let i = 0; i < 2; i++) await plan.getByRole("button", { name: "One less portion of Salmon" }).click();
    assert.equal(await plan.getByRole("button", { name: "One less portion of Salmon" }).isDisabled(), true);
    assert.deepEqual(await page.locator(".week-value").allTextContents(), ["—", "90", "0", "110", "100"]);
    await page.getByText("100 µg · EFSA, for long-term intake.").waitFor();
    await page.getByRole("button", { name: "Nutrients", exact: true }).click();
    await page.getByRole("heading", { name: "10 of 13 covered" }).waitFor();
    assert.equal(new URL(page.url()).hash, "#nutrients", "a direct link still leads back to the list");
    await page.close();
  }
  {
    const { page } = await open("/nutrition#nutrients", 1280, {}, 640);
    await page.getByRole("heading", { name: "Fixture VITD" }).waitFor();
    const row = page.getByRole("region", { name: "Covered" }).getByRole("button").last();
    await row.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 200);
    const target = page.getByRole("region", { name: "Not rated" }).getByRole("button");
    await target.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => scrollY);
    await target.click();
    await page.getByRole("heading", { name: "Fixture CR" }).waitFor();
    await page.waitForTimeout(150);
    assert.ok(Math.abs(await page.evaluate(() => scrollY) - before) < 40, "choosing a row keeps the position on a wide screen");
    assert.equal(await target.getAttribute("aria-current"), "true");
    await page.close();
  }
  const none = { nutrients: [], unrated: [], portions: [] };
  for (const [state, heading] of [[{ ...none, referenceRelease: null }, "No nutrient data yet"], [{ ...none, completeDays: 0 }, "No complete days in this period"],
    [{ ...none, linkedFoods: 0 }, "Your foods are not linked yet"]]) {
    const { page } = await open("/nutrition#nutrients", 390, { view: state });
    await page.getByRole("heading", { name: heading }).waitFor();
    await page.close();
  }
  {
    const bare = nutrients.map(item => ({ ...item, target: null, guideline: null, limit: null, status: null, rated: false, text: "" }));
    const { page } = await open("/nutrition#nutrients", 390, { view: { nutrients: bare, unrated: [], profile: { ...profile, birthDate: null, sex: null, group: null } } });
    await page.getByRole("link", { name: "Add personal details" }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Amounts a day" }).getByRole("button").count(), 14);
    assert.equal(await page.getByRole("region", { name: "Worth a look" }).count(), 0);
    await page.getByRole("link", { name: "Add personal details" }).click();
    await page.getByRole("heading", { name: "Personal details" }).waitFor();
    await page.close();
  }
  {
    const state = { fail: true };
    const { page } = await open("/nutrition#nutrients", 390, state);
    await page.getByRole("alert").getByText("Fixture failure").waitFor();
    state.fail = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByRole("heading", { name: "10 of 13 covered" }).waitFor();
    await page.close();
  }
  for (const width of [320, 1280]) {
    const { page, requests, errors } = await open("/more?settings=preferences", width);
    const section = page.locator("#nutrient-targets");
    await section.getByText("No group yet").waitFor();
    assert.equal(await section.getByRole("button").isDisabled(), true);
    assert.equal(await section.getByLabel("Date of birth").count(), 0);
    await section.getByRole("link", { name: "Add them in Account" }).click();

    const person = page.locator("#personal-details");
    assert.equal(await person.getByRole("button").isDisabled(), true);
    await person.getByLabel("Sex").selectOption("male");
    // The account's day is 4 February 2026, so this is the day before the birthday.
    await person.getByLabel("Date of birth").fill("2007-02-05");
    await person.getByRole("button", { name: "Save personal details" }).click();
    await person.getByText("Personal details saved.").waitFor();
    assert.equal(await overflow(page), 0);

    await page.goto(base + "/more?settings=preferences#nutrient-targets", { waitUntil: "networkidle" });
    await section.getByText("Your group: male, 15 to 18").waitFor();
    await section.getByText("Changes by itself when you turn 19.").waitFor();
    await section.getByRole("radio", { name: /EFSA/ }).check();
    await section.getByText("Your group: male, 18 to 24").waitFor();
    await section.getByRole("button", { name: "Save nutrient targets" }).click();
    await section.getByRole("button", { name: "Saved" }).waitFor();
    assert.deepEqual(requests, [{ birthDate: "2007-02-05", sex: "male" }, { source: "efsa" }]);
    assert.equal(await overflow(page), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Nutrients: list, detail, deep link, scroll position, states and settings passed.");
} finally {
  await browser.close();
}
