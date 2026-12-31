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
const context = await browser.newContext({ serviceWorkers: "block", timezoneId: "Europe/Vienna", locale: "en-GB", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1 });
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
  if (path === "/api/nutrition/day") return json({ day: url.searchParams.get("date"), entries: [], count: 1, partial: false, completeness: "", confidence: "", totals: { kcal: 500, protein: 20, carbs: 50, fat: 10 } });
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

const closedAgain = () => review.waitFor({ state: "detached" });
const log = async name => { assert.equal(await submit.getAttribute("aria-label"), name); };
const view = card.locator(".amount-scale-view");
// What a finger does: touch, then the browser scrolls by itself.
const swipe = pixels => view.evaluate(async (el, by) => {
  el.dispatchEvent(new Event("touchstart"));
  for (let step = 0; step < 8; step++) {
    el.scrollLeft += by / 8;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  }
}, pixels);
const needle = () => view.evaluate(el => Math.round(el.scrollLeft));

try {
  await show("full", false);
  await foods.first().waitFor();
  // Use decides the order. Banana is no favorite, and the unused favorite stays out.
  assert.deepEqual(await foods.evaluateAll(items => items.map(item => item.getAttribute("aria-label"))),
    ["Dates (Fixture)", "Orange juice (fresh)", "Banana", "Greek yogurt 2 % – Fixture", "Butter"]);
  assert.deepEqual(await foods.allInnerTexts(), ["Dates", "Orange juice", "Banana", "Greek yogurt 2 %", "Butter"]);
  assert.equal(await review.count(), 0);
  assert.equal(await submit.count(), 0, "nothing to submit before a food is picked");
  const closed = (await card.boundingBox()).height;
  await shot("closed-390");
  assert.ok(closed < 140, "closed it is one row of foods, not " + closed);
  const tops = await foods.evaluateAll(items => new Set(items.map(item => item.getBoundingClientRect().top)).size);
  assert.equal(tops, 1, "touch swipes the foods instead of wrapping them");

  await foods.nth(0).click();
  await review.waitFor();
  assert.equal(await amount.inputValue(), "140");
  await review.getByText("Dates (Fixture)", { exact: true }).waitFor();
  await review.getByText("392 kcal", { exact: true }).waitFor();
  await review.getByText("20% of daily goal", { exact: true }).waitFor();
  await review.getByRole("img", { name: "892 of 2,000 kcal with this food" }).waitFor();
  await log("Log, 140 g Dates (Fixture)");
  assert.equal(await needle(), 280, "the scale starts at the amount");
  await page.waitForTimeout(350);
  await shot("open-390");
  assert.ok(parseFloat(await amount.evaluate(el => getComputedStyle(el).fontSize)) > 50, "the amount is the largest thing in the card");
  assert.ok((await card.boundingBox()).height > closed);

  // Sliding sets the amount, and the amount moves the scale.
  await swipe(80);
  await page.waitForFunction(() => document.querySelector(".food-amount-number input").value === "180");
  await review.getByText("504 kcal", { exact: true }).waitFor();
  assert.equal(await needle(), 360, "the scale stays where the finger left it");
  await amount.fill("100");
  await page.waitForFunction(() => document.querySelector(".amount-scale-view").scrollLeft === 200);
  assert.equal(await amount.inputValue(), "100", "moving the scale does not change a typed amount");
  await amount.press("ArrowUp");
  assert.equal(await amount.inputValue(), "105");
  await amount.press("ArrowDown");
  const box = await view.boundingBox();
  await page.mouse.click(box.x + box.width / 2 - 21, box.y + 16);
  assert.equal(await amount.inputValue(), "90", "a tap beside a mark takes the mark");
  await page.mouse.move(box.x + box.width / 2, box.y + 16);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + 16, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".food-amount-number input").value === "120"); // A mouse can drag.
  await foods.nth(0).click();
  await closedAgain();

  // A lost answer is retried with the same booking.
  await foods.nth(0).click();
  await amount.fill("87,5");
  await log("Log, 87.5 g Dates (Fixture)");
  state.lose = 1;
  await submit.click();
  await card.getByRole("alert").getByText("Trying again will not log it twice.").waitFor();
  await submit.click();
  await undo.waitFor();
  await closedAgain();
  assert.equal(state.bookings.length, 2);
  assert.equal(state.bookings[0].bookingId, state.bookings[1].bookingId);
  assert.equal(state.bookings[1].quantity, 87.5);
  assert.equal(state.entries.size, 1);
  await undo.click();
  await page.getByText("Removed Dates (Fixture).").waitFor();
  assert.equal(state.deleted, 1);

  // Pieces keep their size. The other unit shows the same amount.
  await foods.nth(2).click();
  await log("Log, 1 piece Banana");
  assert.equal(await amount.inputValue(), "1");
  await card.getByRole("button", { name: "Use g" }).click();
  assert.equal(await amount.inputValue(), "120");
  await amount.fill("185");
  await card.getByRole("button", { name: "Use pieces" }).click();
  assert.equal(await amount.inputValue(), "1.5");
  await review.getByText("160 kcal", { exact: true }).waitFor();
  await submit.click();
  await undo.waitFor();
  const { bookingId, day, ...values } = state.bookings.at(-1);
  assert.ok(bookingId);
  assert.equal(day, "2026-12-30");
  assert.deepEqual(values, { foodId: "banana", pieces: 1.5, amountPerPiece: 120, estimated: true });
  await closedAgain();

  // An amount in the thousands stays one, because the field has no separators.
  await foods.nth(1).click();
  assert.equal(await amount.inputValue(), "1000");
  await foods.nth(1).click();
  await closedAgain();

  // An unusual amount says so, and Enter does not skip the warning.
  await foods.nth(4).click();
  await amount.fill("200");
  await review.getByRole("status").getByText("You usually log up to 20 g.").waitFor();
  assert.equal(await submit.innerText(), "Log anyway");
  const before = state.bookings.length;
  await amount.press("Enter");
  await page.waitForTimeout(200);
  assert.equal(state.bookings.length, before);
  await shot("unusual-390");
  await amount.fill("abc");
  assert.equal(await submit.isDisabled(), true);
  await foods.nth(4).click();
  await closedAgain();

  for (const mode of ["full", "half"]) {
    await show(mode, false);
    await foods.first().waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await foods.nth(3).click();
      await review.waitFor();
      const fits = await card.locator(".home-card").evaluate(el => el.scrollWidth <= el.clientWidth + 1);
      assert.ok(fits, mode + " card fits at " + width);
      await page.waitForTimeout(350);
      await shot(mode + "-" + width);
      await foods.nth(3).click();
      await closedAgain();
    }
  }
  // On a desktop the scale fills the card, and still follows the amount.
  await show("full", false);
  await foods.nth(1).click();
  await review.waitFor();
  await page.waitForTimeout(350);
  const spread = () => view.evaluate(el => (el.scrollWidth - el.clientWidth) / el.clientWidth);
  assert.ok(await spread() > 0.9 && await spread() <= 1, "the scale fills a wide card, not " + await spread());
  const centred = () => view.evaluate(el => Math.abs(el.scrollLeft / (el.scrollWidth - el.clientWidth) - 0.5) < 0.01);
  assert.ok(await centred(), "1000 of 2000 is in the middle");
  await shot("juice-1280");
  const wide = await view.boundingBox();
  await page.mouse.click(wide.x + wide.width / 4, wide.y + 16);
  assert.equal(await amount.inputValue(), "500", "a tap takes the amount under it");
  await amount.fill("1000");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector(".amount-scale-view").scrollLeft === 200);
  assert.equal(await amount.inputValue(), "1000", "resizing keeps the amount");
  await foods.nth(1).click();
  await closedAgain();

  // The number of foods, or a fixed list, is a setting of the card.
  const shortcuts = card.getByRole("group", { name: /^(Most used|Your) foods$/ }).getByRole("button");
  const sheet = page.getByRole("dialog");
  const settings = async change => {
    await page.getByRole("button", { name: "Customize Home" }).click();
    await page.getByRole("button", { name: "Visibility settings for Quick add food" }).click();
    await sheet.waitFor();
    await change();
    await sheet.getByRole("button", { name: "Close" }).click();
    await sheet.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Done", exact: true }).click();
  };
  await show("full", false);
  await settings(async () => { await sheet.getByRole("combobox", { name: "Number of foods" }).selectOption("2"); await shot("settings-most"); });
  assert.deepEqual(await shortcuts.allInnerTexts(), ["Dates", "Orange juice"]);
  await settings(async () => {
    await sheet.getByRole("radio", { name: "Fixed list" }).check();
    const rows = sheet.getByRole("list", { name: "Foods in your list" }).getByRole("listitem");
    assert.deepEqual(await rows.allInnerTexts(), ["Dates (Fixture)", "Orange juice (fresh)"], "a new list starts with the shown foods");
    await sheet.getByRole("searchbox").fill("cheese");
    await sheet.getByRole("button", { name: /^Bio cheese/ }).click();
    await sheet.getByRole("button", { name: /^Move Bio cheese.* up$/ }).click();
    await sheet.getByRole("button", { name: /^Move Bio cheese.* up$/ }).click();
    await sheet.getByRole("button", { name: "Remove Dates (Fixture)" }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Remove Orange juice (fresh)"); // No keyboard on a phone.
    assert.deepEqual(await rows.allInnerTexts(), ["Bio cheese – Fixture brand with a long name", "Orange juice (fresh)"]);
    await shot("settings-fixed");
  });
  assert.deepEqual(await shortcuts.allInnerTexts(), ["Bio cheese", "Orange juice"], "a food that is never logged can be in the list");
  await page.reload();
  await shortcuts.first().waitFor();
  assert.deepEqual(await shortcuts.allInnerTexts(), ["Bio cheese", "Orange juice"], "the list survives a reload");
  await shortcuts.first().click();
  await log("Log, 400 g Bio cheese – Fixture brand with a long name");
  await shortcuts.first().click();
  await settings(() => sheet.getByRole("radio", { name: "Most logged" }).check());
  assert.deepEqual(await shortcuts.allInnerTexts(), ["Dates", "Orange juice"], "the number is kept while a list is used");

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
