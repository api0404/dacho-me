import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL;
const browser = await chromium.launch();
const food = (id, name, unit = "g") => ({ id, name, brand: "", category: "Fixture", unit, macros: { kcal: 118, protein: 6, carbs: 13, fat: 4 },
  source: "Etikett", notes: "", favorite: false, typical: null, suggested: null });
const foods = [food("stew", "Linseneintopf mit Räucherspeck, Karotten und Kartoffelwürfeln"), food("oats", "Oats"), food("creatine", "Creatine"),
  food("falafel", "Falafel"), food("milk", "Milk", "ml"), food("bread", "Bread"), food("cake", "Cake"),
  { ...food("market", "Market falafel"), brand: "Stand 7", source: "", macros: { kcal: null, protein: null, carbs: null, fat: null } },
  ...Array.from({ length: 30 }, (_, index) => food("extra-" + index, "Sample food " + index))];
const part = (code, grams, name) => ({ code, grams, name });
const link = (status, components, unit = "g") => ({ mapping: { unit, status, revision: "r", components }, macroWarnings: [], overrides: null });
const own = (code, name, unit, value, reference, status = "verified", source = "Label") => ({ code, name, unit, value, reference, status, source });
const answers = {
  stew: { ...link("estimated", [part("H764132", 38, "Linsen reif, gekocht"), part("Q120000", 1.25, "Rapsöl")]),
    macroWarnings: [{ macro: "kcal", food: 118, components: 156.4 }, { macro: "fat", food: 4, components: 8.1 }] },
  oats: link("verified", [part("C133000", 90, "Hafer Flocken")]),
  creatine: link("verified", []),
  falafel: { mapping: null, macroWarnings: [], overrides: null },
  "extra-0": { ...link("verified", [part("C133000", 90, "Hafer Flocken")]), overrides: { unit: "g", revision: "o1", nutrients: [
    own("F20:5CN3", "EPA", "g", null, { value: 0.25, complete: true }), own("VITC", "Vitamin C", "mg", 80, { value: 1.23456, complete: false }, "verified", "https://example.com/a-very-long-path/that-has-to-wrap/on-a-narrow-phone/label"),
    own("VITK", "Vitamin K", "µg", 0, null, "estimated")] } },
  "extra-1": { mapping: null, macroWarnings: [], overrides: { unit: "ml", revision: "o1", nutrients: [own("VITC", "Vitamin C", "mg", 16, null)] } },
  milk: link("verified", [part("M111300", 103, "Vollmilch frisch")]),
  bread: link("estimated", [part("B999999", 80, null), part("B201000", 20, "Roggenvollkornbrot")]),
};
try {
  for (const width of [320, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "en-GB", serviceWorkers: "block" });
    const errors = [], requested = [], saved = [];
    const removed = [], questions = [];
    let broken = true, conflict = true;
    page.on("dialog", dialog => { questions.push(dialog.message()); void (questions.length === 1 ? dialog.dismiss() : dialog.accept()); });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "user", role: "user", name: "Tester" } } }));
    await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { nutrition: true } } }));
    await page.route("**/api/nutrition/**", route => {
      const [, , , endpoint, id, detail] = new URL(route.request().url()).pathname.split("/");
      if (endpoint === "goals") return route.fulfill({ json: { kcal: 2600, protein: 160, carbs: 308, fat: 81 } });
      if (endpoint !== "foods") return route.fulfill({ json: {} });
      if (detail === "nutrients") {
        const url = new URL(route.request().url());
        removed.push([route.request().method(), decodeURIComponent(url.pathname.split("/").at(-1)), url.searchParams.get("revision")]);
        if (conflict) { conflict = false; return route.fulfill({ status: 409, json: { error: "The own nutrient values of this food changed." } }); }
        return route.fulfill({ json: { ...answers[id], overrides: { ...answers[id].overrides, revision: "o2", nutrients: answers[id].overrides.nutrients.slice(0, 1) } } });
      }
      if (detail === "components") {
        requested.push(id);
        if (id === "cake" && broken) return route.fulfill({ status: 503, json: { error: "Fixture outage" } });
        return route.fulfill({ json: answers[id] ?? answers.falafel });
      }
      if (route.request().method() === "PATCH") saved.push(id);
      return route.fulfill({ json: { foods } });
    });
    await page.goto(base + "/nutrition#foods");
    const composition = page.getByRole("region", { name: "Components", exact: true });
    const sheet = page.locator(".food-sheet");
    const row = name => page.getByRole("button", { name: new RegExp("^Edit " + name + "\\b") });
    const close = async () => {
      if (await sheet.isVisible()) await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await sheet.waitFor({ state: "hidden" });
    };
    const open = async name => {
      await close();
      await row(name).click();
      await composition.waitFor();
      await composition.getByRole("status").waitFor({ state: "detached" });
      return composition.innerText();
    };
    await row("Oats").waitFor();
    assert.deepEqual(requested, [], "Components are not loaded with the list");

    // Every row shows calories and macros on one line; missing values are not zero.
    assert.match(await row("Oats").innerText(), /118 kcal · P 6 · C 13 · F 4 \/ 100 g/);
    assert.match(await row("Milk").innerText(), /\/ 100 ml/);
    assert.match(await row("Market falafel").innerText(), /Market falafel Stand 7\s+— kcal · P — · C — · F —/);
    assert.ok((await row("Oats").boundingBox()).height <= 66, "rows stay compact");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    // The editor opens in view and leaves the list where it was.
    await row("Sample food 25").scrollIntoViewIfNeeded();
    const scrolled = await page.evaluate(() => scrollY);
    assert.ok(scrolled > 200);
    await row("Sample food 25").focus();
    await page.keyboard.press("Enter");
    await composition.waitFor();
    assert.ok((await composition.boundingBox()).y < 844);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => scrollY), scrolled, "closing keeps the scroll position");
    assert.equal(await row("Sample food 25").evaluate(element => element === document.activeElement), true, "focus returns to the row");
    await row("Sample food 25").click();
    await sheet.getByRole("button", { name: "Save food" }).click();
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => scrollY), scrolled, "saving keeps the scroll position");
    requested.length = saved.length = 0;

    await page.getByRole("searchbox", { name: "Search foods", exact: true }).fill("zzz");
    await page.getByText("No foods match these filters.", { exact: true }).waitFor();
    await page.getByRole("searchbox", { name: "Search foods", exact: true }).fill("");

    const stew = await open(foods[0].name);
    assert.deepEqual(requested, ["stew"]);
    for (const text of ["Estimated", "Linsen reif, gekocht", "H764132", "38 g", "Rapsöl", "1.25 g",
      "Per 100 g they add up to 156 instead of 118 kcal, 8.1 instead of 4 g fat."])
      assert.ok(stew.includes(text), `${text} missing in: ${stew}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    const oats = await open("Oats");
    assert.match(oats, /Verified[^]*Hafer Flocken[^]*90 g/);
    assert.doesNotMatch(oats, /%|total|instead|missing/i, "Components need not add up to 100 g");
    assert.match(await open("Creatine"), /Verified[^]*adds no vitamins, minerals or fatty acids/);
    const falafel = await open("Falafel");
    assert.match(falafel, /not counted in Nutrients/);
    assert.doesNotMatch(falafel, /\b0\b|Estimated|Verified/);
    assert.match(await open("Milk"), /set per 100 g, but this food is now measured in ml[^]*Vollmilch frisch[^]*103 g/);
    const bread = await open("Bread");
    assert.match(bread, /One component is missing from the current BLS release[^]*only partly known/);
    assert.match(bread, /Not in the current BLS release\s+B999999/);

    const mixed = await open("Sample food 0");
    assert.match(mixed, /Own values\s+Per 100 g, used instead of the BLS value/);
    const item = name => composition.locator(".own-nutrient").filter({ hasText: name });
    assert.match(await item("Vitamin C").innerText(), /BLS\s+≥ 1.23 mg\s+Own value\s+80 mg\s+Verified · https:/);
    assert.match(await item("EPA").innerText(), /BLS\s+0.25 g\s+Own value\s+Unknown/, "null is unknown");
    assert.match(await item("Vitamin K").innerText(), /BLS\s+Unknown\s+Own value\s+0 µg\s+Estimated · Label/, "0 is a value");
    assert.equal(await item("Vitamin C").getByRole("link").getAttribute("rel"), "noopener noreferrer");
    assert.equal(await item("Vitamin K").getByRole("link").count(), 0);
    assert.equal(await sheet.evaluate(element => element.scrollWidth <= element.clientWidth), true, "sources wrap");
    if (process.env.OWN_VALUES_SCREENSHOT) await composition.screenshot({ path: process.env.OWN_VALUES_SCREENSHOT + width + ".png" });
    const resetButton = page.getByRole("button", { name: "Reset to BLS: Vitamin C", exact: true });
    assert.ok((await resetButton.boundingBox()).height >= 44);
    await composition.getByRole("button", { name: "Remove: Vitamin K", exact: true }).waitFor();
    await resetButton.click();
    assert.deepEqual(removed, [], "nothing changes without confirmation");
    await resetButton.click();
    await composition.getByRole("alert").getByText(/values of this food changed/).waitFor();
    await resetButton.click();
    await item("Vitamin C").waitFor({ state: "detached" });
    assert.equal(await composition.getByRole("alert").count(), 0);
    assert.deepEqual(removed, [["DELETE", "VITC", "o1"], ["DELETE", "VITC", "o1"]]);
    assert.match(questions[0], /Vitamin C\? The BLS value counts again/);
    assert.equal(await sheet.isVisible(), true, "the food stays open");
    const drink = await open("Sample food 1");
    assert.match(drink, /Only the own values below are counted in Nutrients, all others are unknown/);
    assert.match(drink, /now measured in g\. New entries do not use these values/);

    await open("Cake");
    await composition.getByRole("alert").getByText(/could not be loaded/).waitFor();
    broken = false;
    await composition.getByRole("button", { name: "Retry" }).click();
    await composition.getByText(/not counted in Nutrients/).waitFor();
    broken = true;
    await page.reload();
    await open("Cake");
    await composition.getByRole("alert").waitFor();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Cake with cream");
    await page.getByRole("button", { name: "Save food" }).click();
    await composition.waitFor({ state: "detached" });
    assert.deepEqual(saved, ["cake"], "A failed load does not block saving");

    await close();
    const before = requested.length;
    await page.getByRole("button", { name: "Add food", exact: true }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).waitFor();
    assert.equal(await composition.count(), 0, "A new food has no components yet");
    assert.equal(requested.length, before);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
