import assert from "node:assert/strict";
import test from "node:test";
import {
  entryForUrl, frequentFoods, newFoodHref, noVisits, paletteEntries, paletteRank, parseDay, parseWeight, recentPalette, recordVisit, restoreVisits, searchPalette,
} from "../src/shared/palette.ts";
import { paletteRegister } from "../src/features/palette/register.ts";
import { routeForPath } from "../src/shared/page.ts";
import { canonicalSettings } from "../src/shared/settings.ts";

const today = "2026-12-29"; // a Tuesday
const day = query => parseDay(query, today)?.day;
const options = { today, counts: {}, dayLabel: value => value };
const search = (query, counts = {}, entries = paletteRegister) =>
  searchPalette(entries, query, { ...options, counts }).rows.map(row => [...row.parents, row.title].join(" › "));
const entry = (title, keywords = [], parents = []) =>
  ({ id: title, title, parents, keywords, href: "/" + title, icon: "home", visible: () => true });

test("exact matches come before word starts and word middles", () => {
  const item = entry("Gym occupancy", ["Auslastung"], ["Activity"]);
  assert.equal(paletteRank(item, "gym occupancy"), 0);
  assert.equal(paletteRank(item, "AUSLASTUNG"), 0, "a synonym counts like the title");
  assert.equal(paletteRank(item, "activity gym occupancy"), 0, "so does the whole path");
  assert.equal(paletteRank(item, "occ"), 1);
  assert.equal(paletteRank(item, "activity gym"), 1);
  assert.equal(paletteRank(item, "lastung"), 2);
  assert.equal(paletteRank(item, "activity"), 3, "only the page above matches");
  assert.equal(paletteRank(item, "sleep"), undefined);
  assert.equal(paletteRank(item, "gym sleep"), undefined, "every word has to match");
  assert.equal(paletteRank(item, "u"), undefined, "one letter needs a word start");
  assert.equal(paletteRank(item, "  "), undefined);
  const entries = [entry("Unrest"), entry("Restful"), entry("Rest")];
  assert.deepEqual(search("rest", { Unrest: 90, Restful: 1 }, entries), ["Rest", "Restful", "Unrest"],
    "frequency never beats a better match");
});
test("frequency orders equal matches and the register breaks ties", () => {
  const entries = [entry("Alpha one"), entry("Alpha two"), entry("Alpha three")];
  assert.deepEqual(search("alpha", {}, entries), ["Alpha one", "Alpha two", "Alpha three"]);
  assert.deepEqual(search("rest", {}, [entry("Pause", ["Rest day"]), entry("Rest room")]), ["Rest room", "Pause"], "titles before synonyms");
  assert.equal(paletteRank(entry("Home", ["Start"]), "s"), undefined, "one letter only searches titles");
  assert.deepEqual(search("alpha", { "Alpha three": 5, "Alpha two": 2 }, entries), ["Alpha three", "Alpha two", "Alpha one"]);
});
test("German and English words find the same page, with or without umlauts", () => {
  for (const query of ["sleep", "Schlaf", "activity sleep"]) assert.equal(search(query)[0], "Activity › Sleep", query);
  for (const query of ["Übungen", "ubungen", "exercises"]) assert.equal(search(query)[0], "Activity › Exercises", query);
  assert.equal(search("activity")[0], "Activity");
  assert.deepEqual(search("training").slice(0, 2), ["Activity › Training", "Activity"], "the tab with that name, then its page");
  for (const [query, page] of [["ernahrung", "Nutrition"], ["lebensmittel", "Nutrition › Foods"],
    ["mahlzeiten", "Nutrition › Meals"], ["meals", "Nutrition › Meals"], ["gerichte", "Nutrition › Meals"], ["rezepte", "Nutrition › Meals"], ["recipes", "Nutrition › Meals"], ["gewicht", "Body › Weight"],
    ["maße", "Body › Measurements"], ["masse", "Body › Measurements"], ["orte", "Places"], ["ziele", "Goals"],
    ["einstellungen", "Settings"], ["dark mode", "Settings › Appearance"], ["auslastung", "Activity › Gym occupancy"]])
    assert.equal(search(query)[0], page, query);
  assert.deepEqual(search("zzz"), []);
});

test("dates without a year mean the latest such day that is not in the future", () => {
  assert.equal(day("21.12"), "2026-12-21");
  assert.equal(day(" 21.12. "), "2026-12-21");
  assert.equal(day("29.12"), today);
  assert.equal(day("30.12"), "2025-12-30");
  assert.equal(day("1.2"), "2026-02-01");
  assert.equal(day("29.2"), "2024-02-29", "the last leap year");
  assert.equal(day("21.12.2025"), "2025-12-21");
  assert.equal(day("21. 12. 2025"), "2025-12-21");
  assert.equal(day("21.12.25"), "2025-12-21");
  assert.equal(day("2025-12-21"), "2025-12-21");
});
test("impossible and future dates and other numbers are no day", () => {
  for (const query of ["31.02", "31.4.2025", "0.12", "12.21", "30.12.2026", "2026-12-30", "2026-13-01", "21", "21.", "21.12.202",
    "150g", "1.5 kg", "21/12", "", "morgen", "tomorrow"])
    assert.equal(day(query), undefined, query);
});
test("words for days work in both languages and while typing", () => {
  assert.deepEqual(parseDay("gestern", today), { day: "2026-12-28", exact: true });
  assert.deepEqual(parseDay("Yesterday", today), { day: "2026-12-28", exact: true });
  assert.deepEqual(parseDay("gest", today), { day: "2026-12-28", exact: false });
  assert.equal(day("heute"), today);
  assert.equal(day("today"), today);
  assert.equal(day("vorgestern"), "2026-12-27");
  assert.equal(day("Montag"), "2026-12-28");
  assert.equal(day("sunday"), "2026-12-27");
  assert.equal(day("Mittwoch"), "2026-12-23");
  assert.equal(day("Dienstag"), "2026-12-22", "today has its own word");
  assert.equal(day("ge"), undefined, "two letters are too few");
  assert.equal(parseDay("gestern", "2026-01-01").day, "2025-12-31");
  assert.equal(parseDay("gestern", "2026-03-30").day, "2026-03-29", "clock changes do not shift the day");
});
test("a day leads to Nutrition, Activity and Places", () => {
  assert.deepEqual(searchPalette(paletteRegister, "21.12", options).rows.map(row => row.href), [
    "/nutrition?date=2026-12-21#today", "/training?date=2026-12-21#all-sessions", "/places?day=2026-12-21#history",
  ]);
  assert.deepEqual(search("gestern", { "/places": 4 }), ["Places › 2026-12-28", "Nutrition › 2026-12-28", "Activity › 2026-12-28"]);
});

test("permissions follow the route, the module and the settings", () => {
  const titles = (...grants) => paletteRegister.filter(item => item.visible(grant => grants.includes(grant)))
    .map(item => [...item.parents, item.title].join(" › "));
  const none = titles();
  for (const hidden of ["Nutrition", "Nutrition › Foods", "Activity", "Activity › Sleep", "Body", "Places", "Files", "Journal",
    "Timeline", "Analytics", "Digital Activity", "Admin", "Settings › Places", "Settings › Integrations › School calendar"])
    assert.ok(!none.includes(hidden), hidden);
  for (const shown of ["Home", "Goals", "Pages", "Settings", "Settings › Account"]) assert.ok(none.includes(shown), shown);
  const training = titles("boostcamp");
  assert.ok(training.includes("Activity › Sleep") && training.includes("Timeline"));
  assert.ok(!training.includes("Nutrition") && !training.includes("Admin"));
  assert.ok(titles("admin").includes("Admin"));
});
test("every registered page is unique and opens a known route", () => {
  assert.equal(new Set(paletteRegister.map(item => item.id)).size, paletteRegister.length);
  for (const item of paletteRegister) {
    const url = new URL(item.href, "https://app.dacho.me");
    if (url.pathname === "/oauth/connections") continue;
    assert.equal(routeForPath(url.pathname)?.workspace, true, item.href);
    assert.equal(canonicalSettings(url).href, url.href, item.href + " is not an old address");
  }
  assert.deepEqual(paletteEntries({ title: "A", href: "/files", icon: "files", sections: [{ title: "B", href: "/files#b" }] })
    .map(item => [item.id, item.parents]), [["/files", []], ["/files#b", ["A"]]]);
});

test("an address counts for the most specific registered page", () => {
  const id = path => entryForUrl(paletteRegister, new URL(path, "https://app.dacho.me"))?.id;
  assert.equal(id("/training"), "/training");
  assert.equal(id("/training/#sleep"), "/training#sleep");
  assert.equal(id("/training?session=secret#sessions"), "/training", "records are not remembered");
  assert.equal(id("/nutrition?date=2026-12-21#today"), "/nutrition");
  assert.equal(id("/more?view=analytics#saved"), "/more?view=analytics#saved");
  assert.equal(id("/more?settings=sleep"), "/more?settings=sleep");
  assert.equal(id("/more"), undefined);
});
test("recent pages skip the current one and fall back to the main pages", () => {
  let visits = noVisits();
  assert.deepEqual(recentPalette(paletteRegister, visits, "/home").rows.map(row => row.title),
    ["Nutrition", "Activity", "Body", "Places", "Goals", "Timeline"]);
  for (const id of ["/home", "/places", "/training#sleep", "/places"]) visits = recordVisit(visits, id);
  const recent = recentPalette(paletteRegister, visits, "/places");
  assert.equal(recent.recent, true);
  assert.deepEqual(recent.rows.map(row => row.key), ["/training#sleep", "/home"]);
  assert.equal(visits.counts["/places"], 2);
  assert.deepEqual(recentPalette(paletteRegister.filter(item => item.id !== "/training#sleep"), visits, "/places").rows
    .map(row => row.key), ["/home"], "a page without permission is not shown");
});
test("stored visits are checked and old habits fade", () => {
  const known = new Set(["/a", "/b"]);
  assert.deepEqual(restoreVisits({ recent: ["/b", "/b", 4, "/gone"], counts: { "/a": 3, "/b": -1, "/gone": 2, x: "1" } }, known),
    { recent: ["/b"], counts: { "/a": 3 } });
  for (const broken of [null, 4, "x", [], { recent: {}, counts: 1 }]) assert.deepEqual(restoreVisits(broken, known), noVisits());
  assert.deepEqual(recordVisit({ recent: [], counts: { "/a": 200, "/b": 50 } }, "/a").counts, { "/a": 100, "/b": 25 });
});

const food = (name, more = {}) => ({ id: name, name, brand: "", category: "", uses: 0, ...more });
const foods = [food("Reis gekocht", { uses: 1 }), food("Reis trocken", { uses: 9 }), food("Milchreis"), food("Skyr", { brand: "Fixture dairy", category: "Dairy" }),
  food("Apfel", { category: "Obst", uses: 3 })];
const find = (query, list = foods, entries = paletteRegister) => searchPalette(entries, query, { ...options, foods: list });
const titles = result => result.rows.map(row => row.title);
test("foods need an amount and carry no address", () => {
  const { rows, selected } = find("skyr");
  assert.deepEqual(rows, [{ key: "food:Skyr", parents: [], title: "Skyr", icon: "foodCapture", foodId: "Skyr", detail: "Fixture dairy" }]);
  assert.equal(selected, 0);
  assert.deepEqual(titles(find("fixture dairy")), ["Skyr"]);
  assert.deepEqual(titles(find("obst")), ["Apfel"], "a category finds its foods");
});
test("equally good foods are never preselected", () => {
  const rice = find("reis");
  assert.deepEqual(titles(rice).slice(0, 3), ["Reis trocken", "Reis gekocht", "Milchreis"]);
  assert.equal(rice.selected, -1);
  assert.equal(find("reis trocken").selected, 0, "the full name is clear");
  assert.equal(find("milchr").selected, 0);
  assert.equal(find("skyr", [food("Skyr", { brand: "A" }), food("Skyr", { id: "b", brand: "B" })]).selected, -1, "two brands of the same name");
  assert.equal(find("nutrition", [food("Nutrition bar"), food("Nutrition drink")]).selected, 0, "a page may stay selected, opening it is harmless");
});
test("pages and foods both stay visible", () => {
  const many = Array.from({ length: 20 }, (_, index) => food("Sample " + index, { uses: 99 }));
  const rows = find("s", many).rows;
  assert.equal(rows.length, 10);
  assert.equal(rows.filter(row => row.foodId).length, 6);
});
test("an unknown food only leads to the form", () => {
  const { rows, selected } = find("quinoa");
  assert.deepEqual(rows.map(row => [row.title, row.href]), [["New food “quinoa”", "/nutrition?action=new-food&name=quinoa#foods"]]);
  assert.equal(selected, 0);
  assert.equal(newFoodHref(" Käse & Brot "), "/nutrition?action=new-food&name=K%C3%A4se+%26+Brot#foods");
  const offers = (query, list) => find(query, list).rows.some(row => row.key === "new-food");
  assert.equal(offers("reis"), false, "not next to foods that match");
  assert.equal(offers("sleep"), false, "not for the exact name of a page");
  assert.equal(offers("21.12"), false);
  assert.equal(offers("quinoa", undefined), true);
  assert.deepEqual(searchPalette(paletteRegister, "quinoa", options), { rows: [], selected: -1 }, "not without the food list");
});
test("frequent foods are the four most used ones", () => {
  assert.deepEqual(frequentFoods(foods).map(row => row.title), ["Reis trocken", "Apfel", "Reis gekocht"]);
  assert.equal(frequentFoods(Array.from({ length: 9 }, (_, index) => food("F" + index, { uses: 1 }))).length, 4);
});
test("a typed weight needs a word or a unit", () => {
  for (const query of ["weight 77.65kg", "gewicht 77,65", "Gewicht: 77.65 kg", "77.65 kg", "77,65kg gewicht", "77.65 weight", "Körpergewicht 77.65"])
    assert.equal(parseWeight(query), 77.65, query);
  for (const query of ["77.65", "21.12", "weight", "weight 0", "weight 1.000", "weight 77.655", "weight 170 lb", "reis 80 g", "1 kg reis"])
    assert.equal(parseWeight(query), undefined, query);
  const { rows, selected } = searchPalette(paletteRegister, "gewicht 77,65", { ...options, foods, weight: true });
  assert.deepEqual(rows.map(row => [row.title, row.weight, row.href]), [["77.65 kg", 77.65, undefined]]);
  assert.equal(selected, 0);
  assert.deepEqual(searchPalette(paletteRegister, "gewicht 77,65", options).rows, [], "not without access to Body");
});
