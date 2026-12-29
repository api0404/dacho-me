import assert from "node:assert/strict";
import test from "node:test";
import {
  entryForUrl, noVisits, paletteEntries, paletteRank, parseDay, recentPalette, recordVisit, restoreVisits, searchPalette,
} from "../src/shared/palette.ts";
import { paletteRegister } from "../src/features/palette/register.ts";
import { routeForPath } from "../src/shared/page.ts";
import { canonicalSettings } from "../src/shared/settings.ts";

const today = "2026-12-29"; // a Tuesday
const day = query => parseDay(query, today)?.day;
const options = { today, counts: {}, dayLabel: value => value };
const search = (query, counts = {}, entries = paletteRegister) =>
  searchPalette(entries, query, { ...options, counts }).map(row => [...row.parents, row.title].join(" › "));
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
  for (const [query, page] of [["ernahrung", "Nutrition"], ["lebensmittel", "Nutrition › Foods"], ["gewicht", "Body › Weight"],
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
  assert.deepEqual(searchPalette(paletteRegister, "21.12", options).map(row => row.href), [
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
