import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.FRONTEND_TEST_URL;
const browser = await chromium.launch();
const food = (id, name, unit = "g") => ({ id, name, brand: "", category: "Fixture", unit, macros: { kcal: 118, protein: 6, carbs: 13, fat: 4 },
  source: "Etikett", notes: "", favorite: false, typical: null, suggested: null });
const foods = [food("stew", "Linseneintopf mit Räucherspeck, Karotten und Kartoffelwürfeln"), food("oats", "Oats"), food("creatine", "Creatine"),
  food("falafel", "Falafel"), food("milk", "Milk", "ml"), food("bread", "Bread"), food("cake", "Cake")];
const part = (code, grams, name) => ({ code, grams, name });
const link = (status, components, unit = "g") => ({ mapping: { unit, status, revision: "r", components }, macroWarnings: [] });
const answers = {
  stew: { ...link("estimated", [part("H764132", 38, "Linsen reif, gekocht"), part("Q120000", 1.25, "Rapsöl")]),
    macroWarnings: [{ macro: "kcal", food: 118, components: 156.4 }, { macro: "fat", food: 4, components: 8.1 }] },
  oats: link("verified", [part("C133000", 90, "Hafer Flocken")]),
  creatine: link("verified", []),
  falafel: { mapping: null, macroWarnings: [] },
  milk: link("verified", [part("M111300", 103, "Vollmilch frisch")]),
  bread: link("estimated", [part("B999999", 80, null), part("B201000", 20, "Roggenvollkornbrot")]),
};
try {
  for (const width of [320, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "en-GB", serviceWorkers: "block" });
    const errors = [], requested = [], saved = [];
    let broken = true;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "user", role: "user", name: "Tester" } } }));
    await page.route("**/api/account/access", route => route.fulfill({ json: { modules: { nutrition: true } } }));
    await page.route("**/api/nutrition/**", route => {
      const [, , , endpoint, id, detail] = new URL(route.request().url()).pathname.split("/");
      if (endpoint === "goals") return route.fulfill({ json: { kcal: 2600, protein: 160, carbs: 308, fat: 81 } });
      if (endpoint !== "foods") return route.fulfill({ json: {} });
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
    const open = async name => {
      await page.getByRole("button", { name: "Edit " + name, exact: true }).click();
      await composition.waitFor();
      await composition.getByRole("status").waitFor({ state: "detached" });
      return composition.innerText();
    };
    await page.getByRole("button", { name: "Edit Oats", exact: true }).waitFor();
    assert.deepEqual(requested, [], "Components are not loaded with the list");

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

    const before = requested.length;
    await page.getByRole("button", { name: "Add food", exact: true }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).waitFor();
    assert.equal(await composition.count(), 0, "A new food has no components yet");
    assert.equal(requested.length, before);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
