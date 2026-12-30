import assert from "node:assert/strict";
import { test } from "node:test";
import { references } from "../dist/src/domains/nutrition/nutrient-references.js";
import { nutrientFacts, shortName, statusText, unratedText } from "../dist/src/domains/nutrition/nutrient-text.js";
import { ageGroup, ageOn, goalFor, judge, unitFactor } from "../dist/src/domains/nutrition/nutrient-assessment.js";
import { isFish } from "../dist/src/domains/nutrition/nutrient-view.js";

test("the age group changes on the birthday, not the day before", () => {
  assert.equal(ageOn("2008-03-15", "2027-03-14"), 18);
  assert.equal(ageOn("2008-03-15", "2027-03-15"), 19);
  assert.deepEqual(ageGroup("dge", 18), { from: 15, to: 18 });
  assert.deepEqual(ageGroup("dge", 19), { from: 19, to: 24 });
  assert.deepEqual(ageGroup("efsa", 17), { from: 15, to: 17 });
  assert.deepEqual(ageGroup("efsa", 18), { from: 18, to: 24 });
  assert.deepEqual(ageGroup("nasem", 15), { from: 14, to: 18 });
  assert.deepEqual(ageGroup("nasem", 71), { from: 71, to: null });
  for (const source of ["dge", "efsa", "nasem"]) assert.equal(ageGroup(source, 14), null, source);
  assert.equal(ageOn("2008-02-29", "2026-02-28"), 17);
  assert.equal(ageOn("2008-02-29", "2026-03-01"), 18);
});

const goal = (values) => ({ target: null, limit: null, guideline: null, ...values });
test("status boundaries follow the fixed order", () => {
  const sodium = goal({ guideline: 2400 });
  assert.equal(judge(2400, 100, sodium), "ok");
  assert.equal(judge(2400.1, 100, sodium), "above");
  const zinc = goal({ target: 14, limit: 25 });
  assert.equal(judge(20, 100, zinc), "near", "80 percent of the limit comes before a reached target");
  assert.equal(judge(19.99, 100, zinc), "ok");
  assert.equal(judge(14, 10, zinc), "ok", "a minimum that reaches the target is enough");
  assert.equal(judge(13.99, 100, zinc), "close");
  const target = goal({ target: 100 });
  assert.equal(judge(80, 100, target), "close");
  assert.equal(judge(79.9, 100, target), "low");
  assert.equal(judge(40, 50, target), "close", "gaps in the data are scaled up before calling it low");
  assert.equal(judge(39, 50, target), "low");
});
test("unknown data never becomes a verdict", () => {
  assert.equal(judge(null, 0, goal({ target: 10 })), null);
  assert.equal(judge(5, 0, goal({ target: 10 })), null);
  assert.equal(judge(5, null, goal({ target: 10 })), null);
  assert.equal(judge(5, 100, goal({})), null);
  assert.equal(judge(0, 100, goal({ target: 10 })), "low", "a real zero is an amount");
});

test("texts use real values and cope with few sources", () => {
  const facts = { sources: [{ name: "Oats (rolled)", percent: 41.6 }, { name: "Milk – whole", percent: 20 }],
    percentOfLimit: 91, percentOfGoal: 130, noFish: false };
  assert.equal(statusText("low", facts), "Top source: Oats (42%).");
  assert.equal(statusText("close", { ...facts, noFish: true }), "Top source: Oats (42%). No fish logged.");
  assert.equal(statusText("near", facts), "91% of the limit. Most from Oats and Milk.");
  assert.equal(statusText("above", facts), "130% of the guideline. Most from Oats and Milk.");
  assert.equal(statusText("ok", facts), "Most from Oats and Milk.");
  assert.equal(statusText("ok", { ...facts, sources: facts.sources.slice(0, 1) }), "Most from Oats.");
  assert.equal(statusText("ok", { ...facts, sources: [] }), "");
  assert.equal(statusText("low", { ...facts, sources: [], noFish: true }), "No fish logged.");
  assert.equal(statusText("near", { ...facts, sources: [] }), "91% of the limit.");
  assert.equal(shortName("(plain)"), "(plain)");
  assert.equal(unratedText.fluoride(41.7), "Only 42% has values, tap water is missing");
});

test("fish covers dishes in other BLS groups but not look-alikes", () => {
  for (const code of ["T410100", "Y640312", "X915233", "X1A8060", "X880532", "Y725153", "Q730000", "Y9A1010"])
    assert.equal(isFish(code), true, code);
  for (const code of ["Y687163", "W443000", "X8A1090", "K740100", "E111100", "R912000", "X1A1000"])
    assert.equal(isFish(code), false, code);
});

test("units are converted, and unknown ones fail", () => {
  assert.equal(unitFactor("µg", "mg"), 0.001);
  assert.equal(unitFactor("g", "mg"), 1000);
  assert.throws(() => unitFactor("IU", "mg"));
});

test("goals depend on sex, age and, for EFSA, on energy", () => {
  const { dge, efsa, nasem } = references;
  assert.equal(goalFor(dge.values.VITB6, "male", 17, null).limit, 10.7);
  assert.equal(goalFor(dge.values.VITB6, "male", 18, null).limit, 12, "EFSA limits change at 18, inside the DGE group");
  assert.deepEqual(goalFor(dge.values.FIBT, "male", 18, null), goal({}));
  assert.equal(goalFor(dge.values.FIBT, "male", 19, null).target, 30);
  assert.equal(goalFor(efsa.values.THIA, "male", 20, null).target, null);
  assert.ok(Math.abs(goalFor(efsa.values.THIA, "male", 20, 2390).target - 1) < 0.001);
  assert.equal(goalFor(nasem.values.FE, "female", 50, null).target, 18);
  assert.equal(goalFor(nasem.values.FE, "female", 51, null).target, 8);
});

test("every reference is complete and plausible in all groups", () => {
  for (const [id, source] of Object.entries(references)) {
    assert.match(source.checked, /^\d{4}-\d{2}-\d{2}$/);
    for (const [nutrient, reference] of Object.entries(source.values)) {
      const label = id + " " + nutrient;
      assert.match(reference.url, /^https:\/\//, label);
      assert.ok(nutrientFacts[nutrient], label);
      for (const sex of ["male", "female"]) for (let age = 15; age <= 90; age++) {
        const { target, limit, guideline } = goalFor(reference, sex, age, 2400);
        if (limit !== null) { assert.ok(target < limit, label); assert.ok(id === "nasem" || reference.limitUrl, label); }
        if (nutrient === "NA") assert.ok(guideline > 0 && target === null, label);
        else if (label !== "dge FIBT") assert.ok(target > 0, `${label} ${sex} ${age}`);
      }
    }
    // These limits only cover supplements, added forms or retinol.
    for (const nutrient of ["MG", "FOL", "NIAEQ", "VITAA"]) assert.equal(source.values[nutrient].limit, undefined, id + nutrient);
  }
});
