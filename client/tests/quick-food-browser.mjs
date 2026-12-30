import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const shots = process.env.QUICK_FOOD_SCREENSHOTS;
const browser = await (process.env.PWA_ENGINE === "webkit" ? webkit : chromium).launch();
const macros = kcal => ({ kcal, protein: 5, carbs: 20, fat: 2 });
const make = (id, name, more) => ({ id, name, brand: "", category: "", unit: "g", macros: macros(150), source: "Etikett", notes: "", favorite: false,
  typical: null, suggested: null, amountPerPiece: null, uses: 0, portions: [], ...more });
const catalog = [
  make("cheese", "Bio cheese – Fixture brand with a long name", { favorite: true, typical: 400 }),
  make("dates", "Dates (Fixture)", { macros: macros(280), favorite: true, uses: 43, portions: [{ quantity: 140 }, { quantity: 90 }] }),
  make("juice", "Orange juice (fresh)", { unit: "ml", macros: macros(45), favorite: true, uses: 33, portions: [{ quantity: 1000 }, { quantity: 500 }] }),
  make("banana", "Banana", { macros: macros(89), uses: 22, amountPerPiece: 120, portions: [{ pieces: 1 }, { quantity: 185 }] }),
  make("yogurt", "Greek yogurt 2 % – Fixture", { macros: macros(75), favorite: true, uses: 19, portions: [{ quantity: 500 }] }),
  make("butter", "Butter", { macros: macros(740), favorite: true, uses: 13, portions: [{ quantity: 20 }] }),
];
const state = { bookings: [], entries: new Map(), deleted: 0, lose: 0, insights: [] };
const context = await browser.newContext({ serviceWorkers: "block", timezoneId: "Europe/Vienna", locale: "en-GB", viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
await context.route("**/*", async route => {
  const request = route.request(), method = request.method(), url = new URL(request.url()), path = url.pathname;
  const json = value => route.fulfill({ json: value });
  if (path === "/auth/get-session") return json({ user: { id: "tester", name: "Tester", role: "user", email: "tester@example.test" } });
  if (path === "/api/account/access") return json({ modules: { nutrition: true, analytics: true }, timezone: "Europe/Vienna" });
  if (path === "/api/nutrition/foods") return json({ foods: catalog });
  if (path === "/api/nutrition/entries" && method === "POST") {
    const values = request.postDataJSON(), food = catalog.find(item => item.id === values.foodId);
    state.bookings.push(values);
    state.entries.set(values.bookingId, { id: values.bookingId, foodId: food.id, name: food.name, quantity: values.quantity ?? values.pieces * values.amountPerPiece, unit: food.unit,
      notes: "", revision: "r1", source: "Manuell", quantityStatus: "Genau", macros: food.macros });
    if (state.lose-- > 0) return route.abort("failed");
    return json(state.entries.get(values.bookingId));
  }
  if (path.startsWith("/api/nutrition/entries/") && method === "DELETE") {
    state.entries.delete(path.split("/").at(-1));
    state.deleted++;
    return route.fulfill({ status: 204 });
  }
  if (path === "/api/nutrition/goals") return json({ kcal: 2000, protein: 150, carbs: 200, fat: 70 });
  if (path === "/api/nutrition/history") return json({ days: [] });
  if (path === "/api/nutrition/day") return json({ day: url.searchParams.get("date"), entries: [], count: 0, partial: false, completeness: "", confidence: "", totals: { kcal: null, protein: null, carbs: null, fat: null } });
  if (path === "/api/analytics/discover") return json({ insights: state.insights });
  // Without a saved device profile, Home uses the layout stored in this browser.
  if (path.startsWith("/api/account/workspace-devices")) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
  if (path.startsWith("/api/")) return json({});
  return route.continue();
});
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.clock.setFixedTime(new Date("2026-12-30T11:00:00Z"));
await page.goto(base + "/home");
await page.locator("[data-home-card=nutrition]").waitFor();
const layoutKey = "dacho-preference:tester:home-layout";
const show = async (width, insight) => {
  await page.evaluate(([key, width, insight]) => {
    const card = (id, more) => ({ id, type: id, visible: true, width, ...more });
    const hidden = ["weight", "activity", "training", "gym", "goals", "weeks", "journal-prompts", "sleep"].map(id => card(id, { visible: false }));
    localStorage.setItem(key, JSON.stringify([card("quick-food"), card("nutrition"), card("insight", { visible: insight, context: { condition: "insight-available" } }), ...hidden]));
  }, [layoutKey, width, insight]);
  await page.reload();
};
const card = page.locator("[data-home-card=quick-food]");
const foods = card.getByRole("group", { name: "Most used foods" }).getByRole("button");
const review = card.getByRole("region", { name: /^Log / });
const amount = card.getByRole("textbox", { name: /^Amount/ });
const submit = card.getByRole("button", { name: /^Log/ });
const undo = page.getByRole("button", { name: "Undo", exact: true });
const shot = name => shots && page.screenshot({ path: `${shots}/${name}.png` });

try {
  await show("full", false);
  await foods.first().waitFor();
  // Use decides the order. Banana is no favorite, and the unused favorite stays out.
  assert.deepEqual(await foods.evaluateAll(items => items.map(item => item.getAttribute("aria-label"))),
    ["Dates (Fixture), 140 g", "Orange juice (fresh), 1,000 ml", "Banana, 1 piece", "Greek yogurt 2 % – Fixture, 500 g", "Butter, 20 g"]);
  assert.equal((await foods.first().innerText()).replace(/\s+/g, " "), "Dates 140 g");
  assert.equal(await review.count(), 0);
  assert.equal(await submit.count(), 0, "nothing to submit before a food is picked");
  const closed = (await card.boundingBox()).height;
  await shot("closed-390");

  await foods.nth(0).click();
  await review.waitFor();
  assert.equal(await amount.inputValue(), "140");
  await review.getByText("392 kcal", { exact: true }).waitFor();
  assert.equal(await submit.innerText(), "Log 140 g");
  await shot("open-390");
  assert.ok((await card.boundingBox()).height > closed);
  await foods.nth(0).click();
  assert.equal(await review.count(), 0, "a second tap closes it");

  // A lost answer is retried with the same booking.
  await foods.nth(0).click();
  await amount.fill("87,5");
  assert.equal(await submit.innerText(), "Log 87.5 g");
  state.lose = 1;
  await submit.click();
  await card.getByRole("alert").getByText("Trying again will not log it twice.").waitFor();
  await submit.click();
  await undo.waitFor();
  assert.equal(await review.count(), 0);
  assert.equal(state.bookings.length, 2);
  assert.equal(state.bookings[0].bookingId, state.bookings[1].bookingId);
  assert.equal(state.bookings[1].quantity, 87.5);
  assert.equal(state.entries.size, 1);
  await undo.click();
  await page.getByText("Removed Dates (Fixture).").waitFor();
  assert.equal(state.deleted, 1);

  // Pieces keep their size, and typing switches to grams.
  await foods.nth(2).click();
  assert.equal(await submit.innerText(), "Log 1 piece");
  assert.equal(await amount.inputValue(), "120");
  await submit.click();
  await undo.waitFor();
  const { bookingId, day, ...values } = state.bookings.at(-1);
  assert.ok(bookingId);
  assert.equal(day, "2026-12-30");
  assert.deepEqual(values, { foodId: "banana", pieces: 1, amountPerPiece: 120, estimated: true });

  // An unusual amount needs a second look, and no amount cannot be logged.
  await foods.nth(4).click();
  await amount.fill("200");
  const confirm = card.getByRole("checkbox");
  await confirm.waitFor();
  assert.equal(await submit.isDisabled(), true);
  await confirm.check();
  assert.equal(await submit.isDisabled(), false);
  await amount.fill("abc");
  assert.equal(await submit.isDisabled(), true);
  await card.getByRole("button", { name: "Cancel" }).click();

  for (const mode of ["full", "half"]) {
    await show(mode, false);
    await foods.first().waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await foods.nth(3).click();
      await review.waitFor();
      const fits = await card.locator(".home-card").evaluate(el => el.scrollWidth <= el.clientWidth + 1);
      assert.ok(fits, mode + " card fits at " + width);
      await shot(mode + "-" + width);
      await foods.nth(3).click();
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // Discovery also returns associations it could not rank. They do not open the card.
  const insight = { id: "curated", label: "Fixture association", spearman: null, pairedSamples: 0, coverage: 0, score: null };
  const insightCard = page.locator("[data-home-card=insight]");
  state.insights = [insight];
  const answered = page.waitForResponse("**/api/analytics/discover");
  await show("full", true);
  await answered;
  await foods.first().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await insightCard.count(), 0, "an unranked association is no insight");
  state.insights = [insight, { ...insight, id: "ranked", label: "Ranked fixture", spearman: 0.5, pairedSamples: 40, coverage: 0.8, score: 0.4 }];
  await page.reload();
  await insightCard.getByText("Ranked fixture").waitFor();
  assert.deepEqual(errors, []);
  console.log("Quick add food checks passed.", JSON.stringify({ closed }));
} finally {
  await browser.close();
}
