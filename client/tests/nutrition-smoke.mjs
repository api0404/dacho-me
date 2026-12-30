import {mkdir} from "node:fs/promises";
await mkdir("/tmp/dacho-refinement",{recursive:true});
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const targets = { kcal: 3250, protein: 180, carbs: 408, fat: 100 };
let entries = [];
const incompleteDays = new Set();
let count = 0;
let targetsSaved = 0;
let lastChange;
let earlierGoal;
const yogurt = { id: "yogurt", name: "Greek Yogurt 2%", brand: "Kri Kri", category: "Dairy", unit: "g",
  macros: { kcal: 75, protein: 9.5, carbs: 4.5, fat: 2 }, source: "Etikett", notes: "", typical: 800, suggested: 800, favorite: true };
let foods = [yogurt, { ...yogurt, id: "milk", name: "Whole Milk", brand: "", unit: "ml", typical: 1000, suggested: 1000 }];
let goals = { ...targets };
let referenceSearches = 0, brandSearches = 0;
const rice = { provider: "bls", id: "C123456", name: "Rice raw", brand: "", unit: "g",
  macros: { kcal: 350, protein: 7, carbs: 78, fat: 1 }, sourceUrl: "https://doi.org/10.25826/Data20251217-134202-0", release: "4.0" };
const milk = { provider: "off", id: "1234567890123", name: "Fixture milk", brand: "Fixture", unit: null,
  macros: { kcal: 60, protein: 3.3, carbs: 4.7, fat: 3.5 }, sourceUrl: "https://world.openfoodfacts.org/product/1234567890123", release: "123" };
const summarize = day => ({
  day, count: entries.length, partial: entries.length > 0 && incompleteDays.has(day), completeness: incompleteDays.has(day) ? "Unvollständig" : "Vollständig", confidence: "", duplicateDay: false, entries: [...entries],
  totals: Object.fromEntries(Object.keys(targets).map(key => [key, entries.length
    ? entries.reduce((sum, item) => sum + item.macros[key], 0) : null])),
});

async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "user", role: "user", name: "Tester" } } }));
  await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { nutrition: true } } }));
  await page.route("**/api/nutrition/**", route => {
    const url = new URL(route.request().url());
    const [, , , endpoint, id] = url.pathname.split("/");
    const method = route.request().method();
    if (endpoint === "goals") {
      if (method === "PUT") {
        const draft = route.request().postDataJSON();
        goals = { ...draft, carbs: Math.round((draft.kcal - 4 * draft.protein - 9 * draft.fat) / 4) };
        targetsSaved++;
        return route.fulfill({ json: { goals, source: "00000000-0000-0000-0000-000000000004" } });
      }
      return route.fulfill({ json: goals });
    }
    if (endpoint === "foods" && id === "discovery") {
      if (method === "POST") {
        const input = route.request().postDataJSON();
        const reference = input.provider === "bls" ? rice : milk;
        assert.equal(input.id, reference.id);
        const food = { ...reference, id: "imported-" + input.id, unit: input.unit, category: "", source: "Standardwert", notes: "", favorite: false, typical: null, suggested: null };
        foods = [...foods.filter(item => item.id !== food.id), food];
        return route.fulfill({ json: food });
      }
      const provider = url.searchParams.get("provider"), query = url.searchParams.get("q");
      if (provider === "off") {
        brandSearches++;
        return route.fulfill({ json: { foods: query === milk.id ? [milk] : [] } });
      }
      referenceSearches++;
      return route.fulfill({ json: { available: true, foods: query === "Rice" && !foods.some(item => item.id === "imported-" + rice.id) ? [rice] : [] } });
    }
    if (endpoint === "foods") {
      if (method === "POST") foods = [...foods, { ...route.request().postDataJSON(), id: "new-food" }];
      return route.fulfill({ json: { foods } });
    }
    if (endpoint === "day" && id === "completion" && method === "PUT") {
      const { day, complete } = route.request().postDataJSON();
      if (complete) incompleteDays.delete(day);
      else incompleteDays.add(day);
      return route.fulfill({ status: 204 });
    }
    if (endpoint === "day") return route.fulfill({ json: summarize(url.searchParams.get("date")) });
    if (endpoint === "history") return route.fulfill({ json: { days: [summarize("2026-11-23"),
      { ...summarize("2026-11-22"), count: 0, totals: { kcal: null, protein: null, carbs: null, fat: null } },
      ...(url.searchParams.get("days") === "30" ? [2800] : [3250, 3500]).map((kcal, i) => {
        const day = summarize("2026-11-" + (21 - i));
        return { ...day, ...(earlierGoal && i === 0 && { targets: { ...targets, kcal: earlierGoal } }), count: 1, completeness:i===0?"Vollständig":"Wahrscheinlich vollständig", partial: false, totals: { ...day.totals, kcal } };
      }),
    ] } });
    if (endpoint === "entries") {
      if (method === "POST") {
        const values = route.request().postDataJSON();
        assert.match(values.bookingId, /^[0-9a-f-]{36}$/);
        count++;
        const food = foods.find(item => item.id === values.foodId);
        assert.ok(food, "Use a personal food ID for logging");
        const quantity = values.pieces ? values.pieces * food.amountPerPiece : values.quantity;
        entries.push({ id: String(count), foodId: values.foodId, quantity, name: food.name,
          notes: "", unit: food.unit, quantityStatus: values.estimated ? "Geschätzt" : "Genau", revision: "fixture",
          consumedAt: values.time ? new Date("2026-01-01T" + values.time + ":00+01:00").toISOString() : null,
          loggedQuantity: values.pieces ? { value: values.pieces, unit: "piece" } : null,
          macros: Object.fromEntries(Object.entries(food.macros).map(([key, value]) => [key, quantity * value / 100])) });
      } else if (method === "PATCH") {
        const item = entries.find(entry => entry.id === id);
        const change = route.request().postDataJSON();
        lastChange = change;
        if (change.estimated === false) item.quantityStatus = "Genau";
        if (change.time) item.consumedAt = new Date("2026-01-01T" + change.time + ":00+01:00").toISOString();
        if (change.quantity === undefined) return route.fulfill({ json: item });
        const factor = change.quantity / item.quantity;
        item.quantity = change.quantity;
        Object.keys(item.macros).forEach(key => item.macros[key] *= factor);
      } else if (method === "DELETE") {
        entries = entries.filter(entry => entry.id !== id);
      }
      return route.fulfill({ json: method === "POST" ? entries.at(-1) : method === "PATCH" ? entries.find(entry => entry.id === id) : {} });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected mock route" } });
  });
  await page.goto(base + "/nutrition", { waitUntil: "networkidle" });
  return page;
}

try {
  for (const width of [320, 375, 390, 430, 1280]) {
    const page = await open(width);
    await page.getByRole("heading", { name: "Daily intake" }).waitFor();
    const intake = page.getByRole("region", { name: "Daily nutrition" });
    await intake.getByText(/^Target [\d,]+ kcal$/).waitFor();
    assert.equal(await intake.getByText("Incomplete", { exact: true }).count(), 0, "a day that is still running is not called incomplete");
    const quick = page.getByRole("region", { name: "Foods to add" });
    await quick.getByRole("button", { name: "Log 800 g Greek Yogurt 2%" }).waitFor();
    await quick.getByText("800 g · 600 kcal", { exact: true }).waitFor();
    await quick.getByText("1,000 ml · 750 kcal", { exact: true }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: /^Amount/ }).count(), 0, "the list stays short until a food is opened");
    await quick.getByRole("button", { name: /^Greek Yogurt 2%/ }).click();
    const grams = page.getByRole("textbox", { name: "Amount (g)" });
    const editor = page.getByRole("form", { name: "Log Greek Yogurt 2%" });
    assert.equal(await grams.inputValue(), "800");
    await quick.getByText("75 kcal per 100 g", { exact: true }).waitFor();
    assert.equal(await page.locator(".amount-scale-view").evaluate(el => Math.round(el.scrollLeft)), 800, "the scale starts at the usual amount");
    for (const value of ["1000", "100000", "125,5"]) {
      await grams.fill(value);
      assert.equal(await grams.inputValue(), value);
      const fit = await grams.evaluate(input => ({ text: input.scrollWidth, room: input.clientWidth, right: input.getBoundingClientRect().right,
        unit: input.nextElementSibling.getBoundingClientRect(), form: input.closest("form").getBoundingClientRect().right, size: parseFloat(getComputedStyle(input).fontSize) }));
      assert.ok(fit.text <= fit.room + 1 && fit.unit.left >= fit.right && fit.unit.right <= fit.form && fit.size >= 16, "number and unit fit at " + width + "px: " + JSON.stringify(fit));
    }
    await grams.fill("400");
    await editor.getByText("Protein 38 g", { exact: true }).waitFor();
    await editor.getByText("Carbs 18 g", { exact: true }).waitFor();
    await editor.getByText("Fat 8 g", { exact: true }).waitFor();
    await grams.fill("125,5");
    await editor.getByText("Protein 11.9 g", { exact: true }).waitFor();
    await grams.fill("");
    await editor.getByText("Protein —", { exact: true }).waitFor();
    assert.equal(await editor.getByRole("button", { name: /^Log/ }).isDisabled(), true);
    await grams.fill("100000");
    await editor.getByRole("button", { name: /^Log anyway/ }).waitFor();
    const eaten = page.locator(".quick-food-time > span[aria-hidden]");
    assert.equal(await eaten.textContent(), "Eaten now");
    await page.getByLabel("Eaten at (optional)").fill("08:15");
    assert.equal(await eaten.textContent(), "Eaten 08:15");
    const time = await page.locator(".quick-food-time").evaluate(el => ({ text: el.querySelector("span").getBoundingClientRect().right, clear: el.querySelector("button svg").getBoundingClientRect().left }));
    assert.ok(time.text <= time.clear, "the time and its clear button do not touch at " + width + "px");
    await page.screenshot({path:`/tmp/dacho-refinement/nutrition-${width}.png`,fullPage:true});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await quick.getByRole("button", { name: "Close Greek Yogurt 2%" }).click();
    await editor.waitFor({ state: "detached" });
    // The tapped food stays under the finger, low on the screen and with another food open above it.
    const tapped = async name => {
      const row = quick.getByRole("button", { name });
      const place = async bottom => row.evaluate((el, bottom) => { if (bottom) scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + bottom); return el.getBoundingClientRect().top; }, bottom);
      const before = await place(90), forms = await page.locator(".quick-food-form").count();
      await row.evaluate(el => el.click());
      await page.locator(".quick-food-form").nth(forms).waitFor();
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.equal(await place(), before, "opening a food does not move it at " + width + "px");
    };
    await tapped(/^Greek Yogurt 2%/);
    await tapped(/^Whole Milk/);
    await quick.getByRole("button", { name: "Close Whole Milk" }).click();
    await quick.getByRole("button", { name: "Close Greek Yogurt 2%" }).click();
    assert.equal(await page.locator(".quick-food-form").count(), 0);

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const layout = await page.locator(".nutrition-columns").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    assert.equal(layout, width >= 701 ? 2 : 1);
    await page.close();
  }
  // A crowded day and a broad search: desktop lists scroll in place, phone lists grow with the page.
  const savedFoods = foods;
  foods = Array.from({ length: 36 }, (_, index) => ({
    ...yogurt, id: "fixture-food-" + index, name: "Fixture Food " + (index + 1),
  }));
  entries = Array.from({ length: 24 }, (_, index) => ({
    id: "fixture-entry-" + index, foodId: foods[index].id, quantity: 125, unit: "g",
    notes: "An entry note that can be opened when needed.",
    macros: yogurt.macros, name: foods[index].name, revision: "fixture", quantityStatus: "Genau",
  }));
  for (const width of [390, 1280]) {
    const crowded = await open(width);
    const phone = width < 701;
    const quick = crowded.getByRole("region", { name: "Foods to add" });
    const log = crowded.getByRole("region", { name: "Logged food entries" });
    const search = crowded.getByRole("searchbox", { name: "Search foods to add" });
    await search.fill("Fixture");
    await crowded.getByText(phone ? "36 matches · first 20" : "36 matches", { exact: true }).waitFor();
    assert.equal(await quick.getByRole("button", { name: /^Log 800 g Fixture Food/ }).count(), phone ? 20 : 36);
    const list = async region => region.evaluate(el => ({
      size: el.clientHeight, content: el.scrollHeight, top: el.scrollTop,
    }));
    for (const region of [quick, log]) {
      const dimensions = await list(region);
      if (phone) assert.ok(dimensions.content <= dimensions.size + 1, "phone lists do not scroll inside the page");
      else assert.ok(dimensions.content > dimensions.size && dimensions.size <= 440);
    }
    assert.equal(await crowded.evaluate(() =>
      document.documentElement.scrollHeight <= Math.max(innerHeight, document.body.offsetHeight) + 1
    ), true, "List contents should not extend the document below the visible layout");
    const row = log.getByRole("listitem").first();
    assert.ok((await row.boundingBox()).height <= 76);
    assert.equal(await row.getByRole("button", { name: "Edit", exact: true }).count(), 0);
    const panel = crowded.locator(".nutrition-panel").first();
    assert.equal(await panel.evaluate(el => getComputedStyle(el).borderTopLeftRadius), "14px");
    if (!phone) {
      const searchTop = await search.evaluate(el => el.getBoundingClientRect().top);
      await quick.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.ok((await list(quick)).top > 0);
      assert.equal((await list(log)).top, 0);
      assert.equal(await search.evaluate(el => el.getBoundingClientRect().top), searchTop);
      await search.fill("Food 1");
      assert.equal((await list(quick)).top, 0);

      await log.focus();
      await log.press("End");
      await crowded.waitForFunction(() => document.querySelector('[aria-label="Logged food entries"]')?.scrollTop > 0);
    }
    const last = log.getByRole("listitem").last();
    await last.getByRole("button", { name: "Details for Fixture Food 24" }).click();
    await last.getByText("An entry note that can be opened when needed.", { exact: true }).waitFor();
    await last.getByRole("button", { name: "Edit", exact: true }).click();
    const input = last.getByRole("spinbutton", { name: "Quantity (g)" });
    await input.waitFor();
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    assert.equal(await crowded.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await crowded.close();
  }
  foods = savedFoods;
  entries = [];
  const page = await open(390);
  const tabs = page.getByRole("navigation", { name: "Nutrition", exact: true });
  const dailyIntake = page.getByRole("region", { name: "Daily nutrition" });
  await dailyIntake.getByText(/^Target [\d,]+ kcal$/).waitFor();
  assert.equal(await dailyIntake.getByText("Untracked", { exact: true }).count(), 0, "today is still running");
  const logDate = page.getByLabel("Log date"), todayValue = await logDate.inputValue();
  await logDate.fill("2026-01-02");
  await dailyIntake.getByText("Untracked", { exact: true }).waitFor();
  await logDate.fill(todayValue);
  await dailyIntake.getByText("Untracked", { exact: true }).waitFor({ state: "detached" });
  await page.getByRole("searchbox", { name: "Search foods to add" }).fill("Greek");
  assert.equal(await page.getByRole("button", { name: /Whole Milk/ }).count(), 0);
  // One tap logs the usual amount, and Undo takes it back.
  await page.getByRole("button", { name: "Log 800 g Greek Yogurt 2%" }).click();
  await page.getByText("Logged Greek Yogurt 2% · 800 g.").waitFor();
  await dailyIntake.getByText("kcal remaining", { exact: true }).waitFor();
  await dailyIntake.getByText(/^600 \/ /).waitFor();
  assert.equal(await dailyIntake.getByRole("progressbar").count(), 4, "calories and three macros, as on Home");
  assert.equal(entries.at(-1).quantity, 800);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByText("Removed Greek Yogurt 2%.").waitFor();
  assert.equal(entries.length, 0);
  count = 0;
  await page.getByRole("button", { name: /^Greek Yogurt 2%/ }).click();
  const quantity = page.getByRole("textbox", { name: "Amount (g)" });
  await quantity.fill("400");
  await page.getByText("300 kcal", { exact: true }).waitFor();
  await quantity.press("Enter");
  await page.getByText("Logged Greek Yogurt 2% · 400 g.").waitFor();
  await quantity.waitFor({ state: "detached" });
  const list = page.getByRole("region", { name: "Today’s food" });
  await list.getByText("300 kcal", { exact: true }).waitFor();
  assert.equal(count, 1);
  await list.getByRole("button", { name: "Details for Greek Yogurt 2%" }).click();
  await list.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Quantity (g)" }).fill("200");
  await page.getByRole("button", { name: "Save entry" }).click();
  await list.getByText("150 kcal", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Mark day complete" }).count(),0);

  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await Promise.all([
    page.waitForRequest("**/api/nutrition/history?*"),
    tabs.getByRole("link", { name: "History" }).click(),
  ]);
  assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
  await page.getByText("Untracked", { exact: true }).waitFor();
  await page.getByText("Goal reached", { exact: true }).waitFor();
  const dailyAverage = page.locator(".nutrition-history-primary");
  await dailyAverage.getByText("2,300 kcal", { exact: true }).waitFor();
  await dailyAverage.getByText("3 days included", { exact: true }).waitFor();
  const coverage = dailyAverage.locator(".nutrition-history-coverage");
  const historyRange = await page.getByRole("combobox", {name:"Date range",exact:true}).inputValue();
  await coverage.getByText("3 / "+historyRange,{exact:true}).waitFor();
  assert.equal(await page.locator(".nutrition-history-summary > .dashboard-stat").count(),1);
  assert.equal(await dailyAverage.locator(".nutrition-history-logged").count(),0);

  const historyDay = page.locator(".nutrition-history-item").first();
  const dayOptions = historyDay.getByRole("button", { name: /^Day options for / });
  await dayOptions.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Mark incomplete", exact: true }).click();
  await sheet.getByRole("button", { name: "Include in averages", exact: true }).waitFor();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await dailyAverage.getByText("3,375 kcal", { exact: true }).waitFor();
  await dailyAverage.getByText("2 days included",{exact:true}).waitFor();
  await coverage.getByText("3 / "+historyRange,{exact:true}).waitFor();
  await dailyAverage.getByText("All logged days",{exact:true}).waitFor();
  await dailyAverage.getByText("1 excluded from average",{exact:true}).waitFor();

  await historyDay.getByText("Incomplete", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "#history");
  const untracked = page.locator(".nutrition-history-item").filter({ hasText: "Untracked" });
  assert.equal(await untracked.getByRole("button", { name: /^Day options for / }).count(),0);
  await page.getByText("+250 kcal over", { exact: true }).waitFor();
  for (const width of [320, 375, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const summaryLayout=await dailyAverage.evaluate(panel=>{
      const coverage=panel.querySelector(".nutrition-history-coverage").getBoundingClientRect();
      const bounds=panel.getBoundingClientRect();
      return {fullWidth:Math.abs(bounds.width-panel.parentElement.getBoundingClientRect().width)<1,coverageFits:coverage.left>=bounds.left&&coverage.right<=bounds.right&&coverage.bottom<=bounds.bottom,overflow:panel.scrollWidth>panel.clientWidth+1};
    });
    assert.ok(summaryLayout.fullWidth&&summaryLayout.coverageFits&&!summaryLayout.overflow,"Compact history summary fits at "+width);
    const bars = await page.locator(".nutrition-history-bar").evaluateAll(elements => elements.map(bar => {
      const fill = bar.querySelector(".nutrition-history-fill").getBoundingClientRect();
      const marker = bar.querySelector(".nutrition-history-goal").getBoundingClientRect();
      const over = bar.querySelector(".nutrition-history-over");
      return {
        end: fill.right, marker: marker.left + marker.width / 2, trackEnd: bar.getBoundingClientRect().right,
        overflow: over?.getBoundingClientRect().width || 0,
        overflowEnd: over?.getBoundingClientRect().right,
        distinctColor: !!over && getComputedStyle(over).backgroundColor !== getComputedStyle(bar.firstElementChild).backgroundColor,
      };
    }));
    assert.equal(bars.length, 3);
    const [under, exact, above] = bars;
    assert.ok(under.end < under.marker);
    assert.ok(exact.trackEnd > exact.marker && Math.abs(exact.end - exact.marker) < 1);
    assert.ok(Math.abs(above.end - above.marker) < 1 && above.overflow > 0 && above.distinctColor);
    assert.ok(Math.abs(under.marker - above.marker) < 1, "Goal markers align across rows");
    assert.ok(Math.abs(above.overflowEnd - above.trackEnd) < 1, "Highest day fills the bar");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole("combobox", { name: "Date range", exact: true }).selectOption("30");
  assert.equal(await page.getByRole("combobox", { name: "Date range", exact: true }).inputValue(), "30");
  await page.locator(".nutrition-history-primary").getByText("2,800 kcal", { exact: true }).waitFor();
  await coverage.getByText("2 / 30",{exact:true}).waitFor();
  assert.equal(await page.locator(".nutrition-history-over").count(), 0);
  assert.match(await untracked.first().innerText(), /Untracked/);
  assert.doesNotMatch(await untracked.first().innerText(), /\b0\b|kcal/, "a missing day is not zero");
  assert.ok((await untracked.first().boundingBox()).height <= 48, "untracked days take one line");
  const goalInReach = await page.locator(".nutrition-history-bar").first().evaluate(track => {
    const marker = track.querySelector(".nutrition-history-goal").getBoundingClientRect();
    return Math.abs(marker.left + marker.width / 2 - track.getBoundingClientRect().right) < 1;
  });
  assert.equal(goalInReach, true, "Goal remains at the end when all days are below target");
  await dayOptions.click();
  await sheet.getByRole("button", { name: "Include in averages", exact: true }).click();
  await sheet.getByRole("button", { name: "Mark incomplete", exact: true }).waitFor();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await dailyAverage.getByText("1,475 kcal", { exact: true }).waitFor();
  await tabs.getByRole("link", { name: "Today" }).click();
  await page.getByRole("button", { name: "Details for Greek Yogurt 2%" }).click();
  const remove = page.getByRole("button", { name: "Remove Greek Yogurt 2%" });
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await dailyIntake.getByText(/^Target [\d,]+ kcal$/).waitFor();
  await page.reload();
  await dailyIntake.getByText(/^Target [\d,]+ kcal$/).waitFor();
  await tabs.getByRole("link", { name: "Foods" }).click();
  await page.getByRole("heading", { name: "Food catalog" }).waitFor();
  // On a phone the list leaves out where the values come from; the editor shows it.
  await page.getByRole("button", { name: /^Edit Greek Yogurt 2%/ }).click();
  const source = page.locator(".food-edit").getByRole("combobox", { name: "Nutrition data source" });
  await source.waitFor();
  assert.equal(await source.evaluate(select => select.selectedOptions[0].text), "Verified label");
  await page.locator(".food-sheet").getByRole("button", { name: "Close", exact: true }).click();
  await source.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Test oats");
  const form = page.locator(".food-edit");
  for (const [label, value] of [["Calories (kcal)", "370"], ["Protein (g)", "13"], ["Carbs (g)", "62"], ["Fat (g)", "7"]])
    await form.getByRole("spinbutton", { name: new RegExp(label.replace(/[()]/g, "\\$&")) }).fill(value);
  await page.getByRole("button", { name: "Save food" }).click();
  await page.getByRole("button", { name: "Edit Test oats" }).waitFor();
  await tabs.getByRole("link", { name: "Today" }).click();
  const search = page.getByRole("searchbox", { name: "Search foods to add" });
  await search.fill("Rice");
  await page.getByRole("button", { name: /Rice raw/ }).click();
  const review = page.locator(".discovery-review");
  await review.getByRole("spinbutton").fill("200");
  assert.equal(brandSearches, 0, "Typing never triggers remote brand lookup");
  await review.getByRole("button", { name: "Add to day" }).click();
  await page.getByText("Logged Rice raw · 200 g.").waitFor();
  assert.equal(entries.at(-1).foodId, "imported-" + rice.id);
  assert.equal(entries.at(-1).macros.kcal, 700);
  assert.ok(referenceSearches > 0);
  await search.fill(milk.id);
  await page.getByRole("button", { name: "Look up barcode" }).click();
  await page.getByRole("button", { name: /Fixture milk/ }).click();
  assert.equal(await review.getByRole("button", { name: "Add to day" }).isDisabled(), true);
  await review.getByRole("combobox").selectOption("ml");
  await review.getByRole("spinbutton").fill("500");
  await review.getByRole("button", { name: "Add to day" }).click();
  await page.getByText("Logged Fixture milk · 500 ml.").waitFor();
  assert.equal(entries.at(-1).unit, "ml");
  assert.equal(entries.at(-1).macros.kcal, 300);
  assert.equal(brandSearches, 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // A time and an estimate belong to the food that is open. Pieces are always an estimate.
  foods = [...foods, { ...yogurt, id: "egg", name: "Fixture egg", brand: "", amountPerPiece: 60, typical: 60, suggested: 60 }];
  await page.goto(base + "/nutrition", { waitUntil: "networkidle" });
  await page.getByRole("searchbox", { name: "Search foods to add" }).fill("egg");
  await page.getByRole("button", { name: /^Fixture egg/ }).click();
  await page.getByLabel("Eaten at (optional)").fill("08:15");
  const estimate = page.getByRole("button", { name: "Estimated", exact: true });
  assert.equal(await estimate.getAttribute("aria-pressed"), "false");
  await page.getByText("45 kcal", { exact: true }).waitFor();
  await estimate.click();
  await page.getByText("~45 kcal", { exact: true }).waitFor();
  await estimate.click();
  await page.getByRole("button", { name: "Use pieces" }).click();
  await page.getByRole("textbox", { name: "Amount (pieces)" }).fill("2");
  await page.getByText("~90 kcal", { exact: true }).waitFor();
  assert.equal(await estimate.getAttribute("aria-pressed"), "true");
  await page.screenshot({ path: "/tmp/dacho-refinement/nutrition-meal-390.png", fullPage: true });
  await page.getByRole("button", { name: "Log, 2 pieces Fixture egg" }).click();
  await page.getByText("Logged Fixture egg · 2 pieces ≈ 120 g.").waitFor();
  const egg = page.getByRole("region", { name: "Logged food entries" }).getByRole("listitem").filter({ hasText: "Fixture egg" });
  await egg.getByText(/08:15 · 2 pieces · 120 g\s+·\s+Estimated/).waitFor();
  await egg.getByRole("button", { name: "Details for Fixture egg" }).click();
  await egg.getByRole("button", { name: "Edit", exact: true }).click();
  assert.equal(await egg.getByRole("spinbutton", { name: "Pieces" }).inputValue(), "2");
  await egg.getByLabel("Eaten at", { exact: true }).last().fill("09:30");
  await page.screenshot({ path: "/tmp/dacho-refinement/nutrition-entry-390.png", fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await egg.getByRole("button", { name: "Save entry" }).click();
  await egg.getByText(/09:30 · 2 pieces/).waitFor();
  assert.deepEqual(lastChange, { time: "09:30", revision: "fixture" });
  await egg.getByRole("button", { name: "Details for Fixture egg" }).click();
  await egg.getByRole("button", { name: "Confirm amount" }).click();
  await page.getByText("Amount confirmed.").waitFor();
  await egg.getByText("Estimated").waitFor({ state: "detached" });
  await egg.getByRole("button", { name: "Details for Fixture egg" }).click();
  await egg.getByRole("button", { name: "Edit", exact: true }).click();
  await egg.getByRole("button", { name: "Change food" }).click();
  await egg.getByRole("searchbox", { name: "Search your foods" }).fill("Greek");
  await egg.getByRole("button", { name: /Greek Yogurt/ }).click();
  await egg.getByRole("spinbutton", { name: "Quantity (g)" }).fill("150");
  await egg.getByRole("button", { name: "Save entry" }).click();
  await page.getByText("Entry updated.").last().waitFor();
  assert.deepEqual(lastChange, { foodId: "yogurt", quantity: 150, estimated: false, revision: "fixture" });
  // A day is compared with the goal that applied then, not with today's.
  earlierGoal = 3000;
  await page.goto(base + "/nutrition#history", { waitUntil: "networkidle" });
  await page.getByRole("combobox", { name: "Date range", exact: true }).selectOption("7");
  await page.getByText("Goal on that day").waitFor();
  await page.getByText("+250 kcal over", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("Goal reached", { exact: true }).count(), 0);
  await page.goto(base + "/more?settings=nutrition");
  await page.getByRole("button", { name: "Save targets" }).waitFor();
  await page.getByRole("spinbutton", { name: "Calories (kcal)", exact: true }).fill("3300");
  await page.getByRole("button", { name: "Save targets" }).click();
  await page.getByText("Targets saved.").waitFor();
  assert.equal(targetsSaved, 1);
  console.log("Nutrition tracker works at 320, 390, and 1280px, including Quick Add, edit, delete, history, food creation and settings");
} finally {
  await browser.close();
}
