import {mkdir} from "node:fs/promises";
await mkdir("/tmp/dacho-refinement",{recursive:true});
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const targets = { kcal: 3250, protein: 180, carbs: 408, fat: 100 };
const ids = { catalog: "00000000-0000-0000-0000-000000000001", entries: "00000000-0000-0000-0000-000000000002",
  daily: "00000000-0000-0000-0000-000000000003", goals: null };
let entries = [];
const incompleteDays = new Set();
let count = 0;
let targetsSaved = 0;
let unlinkFails = false;
const yogurt = { id: "yogurt", name: "Greek Yogurt 2%", brand: "Kri Kri", category: "Dairy", unit: "g",
  macros: { kcal: 75, protein: 9.5, carbs: 4.5, fat: 2 }, source: "Etikett", notes: "", typical: 800, suggested: 800, favorite: true };
let foods = [yogurt, { ...yogurt, id: "milk", name: "Whole Milk", brand: "", unit: "ml", typical: 1000, suggested: 1000 }];
let configured = true;
let goals = { ...targets };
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
    if (endpoint === "settings") return route.fulfill({ json: { connected: configured, sources: configured ? ids : null } });
    if (endpoint === "goals") {
      if (method === "PUT") {
        const draft = route.request().postDataJSON();
        goals = { ...draft, carbs: Math.round((draft.kcal - 4 * draft.protein - 9 * draft.fat) / 4) };
        targetsSaved++;
        return route.fulfill({ json: { goals, source: "00000000-0000-0000-0000-000000000004" } });
      }
      return route.fulfill({ json: goals });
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
    if (endpoint === "repair") return route.fulfill({ json: { removed: 1, unverified: 0 } });
    if (endpoint === "day") return route.fulfill({ json: summarize(url.searchParams.get("date")) });
    if (endpoint === "history") return route.fulfill({ json: { days: [summarize("2026-11-23"),
      { ...summarize("2026-11-22"), count: 0, totals: { kcal: null, protein: null, carbs: null, fat: null } },
      ...(url.searchParams.get("days") === "30" ? [2800] : [3250, 3500]).map((kcal, i) => {
        const day = summarize("2026-11-" + (21 - i));
        return { ...day, count: 1, completeness:i===0?"Vollständig":"Wahrscheinlich vollständig", partial: false, totals: { ...day.totals, kcal } };
      }),
    ] } });
    if (endpoint === "entries") {
      if (method === "POST") {
        const values = route.request().postDataJSON();
        assert.match(values.bookingId, /^[0-9a-f-]{36}$/);
        count++;
        entries.push({ id: String(count), foodId: values.foodId, quantity: values.quantity, name: "Greek Yogurt 2%",
          notes: "", unit: "g", quantityStatus: "Genau", revision: "fixture",
          macros: Object.fromEntries(Object.entries(yogurt.macros).map(([key, value]) => [key, values.quantity * value / 100])) });
      } else if (method === "PATCH") {
        const item = entries.find(entry => entry.id === id);
        const change = route.request().postDataJSON();
        const factor = change.quantity / item.quantity;
        item.quantity = change.quantity;
        Object.keys(item.macros).forEach(key => item.macros[key] *= factor);
      } else if (method === "DELETE") {
        entries = entries.filter(entry => entry.id !== id);
        if (unlinkFails) {
          unlinkFails = false;
          return route.fulfill({ status: 503, json: { error: "Entry trashed. Retry the daily-log unlink." } });
        }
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
    await page.getByRole("button", { name: "Add Greek Yogurt 2%" }).waitFor();
    const grams = page.getByRole("spinbutton", { name: "Quantity for Greek Yogurt 2% in grams" });
    const milliliters = page.getByRole("spinbutton", { name: "Quantity for Whole Milk in milliliters" });
    const gramBox = await grams.boundingBox();
    const mlBox = await milliliters.boundingBox();
    assert.equal(gramBox.width, mlBox.width);
    assert.equal(gramBox.x, mlBox.x);
    for (const value of ['1000','1500','100000','125,5']) {
      await grams.fill(value);
      assert.equal(await grams.inputValue(),value);
      for (const field of [grams,milliliters]) {
        const fit = await field.evaluate(input=>{
          const box=input.getBoundingClientRect(),unit=input.parentElement.querySelector('.quick-unit').getBoundingClientRect();
          const wrapper=input.parentElement.getBoundingClientRect();
          const add=input.closest('form').querySelector('.quick-add-button').getBoundingClientRect();
          const css=getComputedStyle(input),canvas=document.createElement('canvas'),context=canvas.getContext('2d');
          context.font=css.font;
          const available=input.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
          return {unitGap:unit.left-box.right,unitInset:wrapper.right-unit.right,addGap:add.left-wrapper.right,textWidth:context.measureText(input.value).width,available,fontSize:parseFloat(css.fontSize)};
        });
        assert.ok(fit.unitGap >= -0.5 && fit.unitInset >= 0 && fit.addGap <= 8 && fit.textWidth <= fit.available + 1 && fit.fontSize >= 16, 'number and unit fit at '+width+'px: '+JSON.stringify(fit));
      }
    }
    await grams.fill('1500');
    await page.screenshot({path:`/tmp/dacho-refinement/nutrition-${width}.png`,fullPage:true});
    await grams.fill('800');

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const layout = await page.locator(".nutrition-columns").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    assert.equal(layout, width >= 701 ? 2 : 1);
    await page.close();
  }
  // Use a crowded day and a broad catalog search to exercise both scroll regions.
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
    const quick = crowded.getByRole("region", { name: "Foods to add" });
    const log = crowded.getByRole("region", { name: "Logged food entries" });
    const search = crowded.getByRole("searchbox", { name: "Search foods to add" });
    await search.fill("Fixture");
    await crowded.getByText("36 matches").waitFor();
    const list = async region => region.evaluate(el => ({
      size: el.clientHeight, content: el.scrollHeight, top: el.scrollTop,
    }));
    for (const region of [quick, log]) {
      const dimensions = await list(region);
      assert.ok(dimensions.content > dimensions.size && dimensions.size <= 440);
    }
    assert.equal(await crowded.evaluate(() =>
      document.documentElement.scrollHeight <= Math.max(innerHeight, document.body.offsetHeight) + 1
    ), true, "List contents should not extend the document below the visible layout");
    const row = log.getByRole("listitem").first();
    assert.ok((await row.boundingBox()).height <= 76);
    assert.equal(await row.getByRole("button", { name: "Edit", exact: true }).count(), 0);
    const panel = crowded.locator(".nutrition-panel").first();
    assert.equal(await panel.evaluate(el => getComputedStyle(el).borderTopLeftRadius), "14px");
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
  await page.getByRole("region", { name: "Daily nutrition" }).getByText("Untracked", { exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Search foods to add" }).fill("Greek");
  assert.equal(await page.getByRole("button", { name: "Add Whole Milk" }).count(), 0);
  const quantity = page.getByRole("spinbutton", { name: "Quantity for Greek Yogurt 2%" });
  await quantity.fill("400");
  await page.getByText(/Kri Kri · 300 kcal/).waitFor();
  await quantity.press("Enter");
  await page.getByText("Added Greek Yogurt 2% · 400 g.").waitFor();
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
  const historyDay = page.locator(".nutrition-history-item").first();
  const dayOptions = historyDay.getByRole("button", { name: /^Day options for / });
  await dayOptions.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Mark incomplete", exact: true }).click();
  await sheet.getByRole("button", { name: "Include in averages", exact: true }).waitFor();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await dailyAverage.getByText("3,375 kcal", { exact: true }).waitFor();
  await historyDay.getByText("Incomplete", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "#history");
  const untracked = page.locator(".nutrition-history-item").filter({ hasText: "Untracked" });
  assert.equal(await untracked.getByRole("button", { name: /^Day options for / }).count(),0);
  await page.getByText("+250 kcal over", { exact: true }).waitFor();
  for (const width of [320, 375, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 900 });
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
  assert.equal(await page.locator(".nutrition-history-over").count(), 0);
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
  unlinkFails = true;
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await page.getByText(/Entry trashed\. Retry the daily-log unlink\./).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await remove.click();
  await page.getByRole("region", { name: "Daily nutrition" }).getByText("Untracked", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("region", { name: "Daily nutrition" }).getByText("Untracked", { exact: true }).waitFor();
  await tabs.getByRole("link", { name: "Foods" }).click();
  await page.getByRole("heading", { name: "Food catalog" }).waitFor();
  await page.getByText(/Verified label/).first().waitFor();
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Test oats");
  const form = page.locator(".food-edit");
  for (const [label, value] of [["Calories (kcal)", "370"], ["Protein (g)", "13"], ["Carbs (g)", "62"], ["Fat (g)", "7"]])
    await form.getByRole("spinbutton", { name: new RegExp(label.replace(/[()]/g, "\\$&")) }).fill(value);
  await page.getByRole("button", { name: "Save food" }).click();
  await page.getByRole("button", { name: "Edit Test oats" }).waitFor();
  await page.goto(base + "/more?settings=nutrition");
  await page.getByRole("button", { name: "Save targets" }).waitFor();
  await page.getByRole("spinbutton", { name: "Calories (kcal)", exact: true }).fill("3300");
  await page.getByRole("button", { name: "Save targets" }).click();
  await page.getByText("Targets saved to Notion.").waitFor();
  assert.equal(targetsSaved, 1);
  await page.getByText("Advanced database configuration", { exact: true }).click();
  await page.getByLabel("Food catalog data source ID").waitFor();
  assert.equal(await page.getByLabel("Food catalog data source ID").inputValue(), ids.catalog);
  await page.getByRole("button", { name: "Repair daily-log links" }).click();
  await page.getByText("Removed 1 stale link.", { exact: true }).waitFor();
  configured = false;
  await page.goto(base + "/nutrition");
  await page.getByRole("link", { name: "Open settings" }).waitFor();
  console.log("Nutrition tracker works at 320, 390, and 1280px, including Quick Add, edit, delete, history, food creation and settings");
} finally {
  await browser.close();
}
