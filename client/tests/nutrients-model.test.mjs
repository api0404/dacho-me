import assert from "node:assert/strict";
import { test } from "node:test";
import { ageGroup, ageOn, amountText, covered, detailBar, groupLabel, listBar, needsAttention, nutrientInHash, planResult, weekChart } from "../src/features/nutrition/nutrients.ts";

const item = (values) => ({ id: "X", name: "X", unit: "mg", amount: 10, coveragePercent: 100, target: 20, limit: null, guideline: null,
  status: "low", rated: true, weeks: [], sources: [], ...values });

test("amounts say at least when data is missing, and unknown stays unknown", () => {
  assert.equal(amountText(item({ coveragePercent: 95 })), "10");
  assert.equal(amountText(item({ coveragePercent: 94.9 })), "≥ 10");
  assert.equal(amountText(item({ coveragePercent: null })), "≥ 10");
  assert.equal(amountText(item({ amount: null, coveragePercent: 0 })), "—");
  assert.equal(amountText(item({ amount: 1.44 })), "1.4");
  assert.equal(amountText(item({ amount: 1234.5 })), "1,235");
});
test("lists put low values first and the closest covered value on top", () => {
  const items = [item({ id: "a", status: "above", target: null, guideline: 5 }), item({ id: "b", amount: 19, status: "close" }), item({ id: "c", amount: 9 }),
    item({ id: "d", amount: 3 }), item({ id: "e", amount: 60, status: "ok" }), item({ id: "f", amount: 21, status: "ok" }), item({ id: "g", status: null })];
  assert.deepEqual(needsAttention(items).map(({ id }) => id), ["d", "c", "b", "a"]);
  assert.deepEqual(covered(items).map(({ id }) => id), ["f", "e"]);
});
test("bars keep the mark inside and show a limit only when it matters", () => {
  assert.deepEqual(listBar(item({})), { fill: 50, mark: 100 });
  assert.equal(listBar(item({ status: "near", limit: 10, amount: 30 })).mark < 100, true);
  assert.deepEqual(listBar(item({ status: "ok", amount: 100 })), { fill: 100, mark: 40 });
  assert.equal(detailBar(item({ limit: 100 })).limit, null);
  assert.equal(detailBar(item({ limit: 19 })).limit > 0, true);
  assert.equal(detailBar(item({ target: null })), null);
});
test("weeks without data have no bar", () => {
  const chart = weekChart(item({ weeks: [{ start: "2026-01-01", end: "2026-01-07", days: 0, amount: null }, { start: "2026-01-08", end: "2026-01-14", days: 2, amount: 0 }] }));
  assert.deepEqual(chart.bars.map(bar => bar.height), [null, 0]);
  assert.equal(chart.kind, "target");
  assert.equal(weekChart(item({ status: "near", limit: 11 })).line, 11);
});
test("portions a week are spread over seven days", () => {
  const plan = planResult(item({}), [{ code: "S", name: "", label: "", adds: { X: 35 } }], { S: 2 });
  assert.deepEqual([plan.total, plan.baseWidth, plan.extraWidth, plan.mark], [20, 50, 50, 100]);
  assert.equal(planResult(item({}), [], {}).total, 10);
});
test("the settings preview uses the same age rule", () => {
  assert.equal(ageOn("2008-03-15", "2027-03-14"), 18);
  assert.equal(ageOn("2008-03-15", "2027-03-15"), 19);
  assert.equal(groupLabel(ageGroup([15, 19, 25], 18)), "15 to 18");
  assert.equal(groupLabel(ageGroup([15, 19, 25], 30)), "25 and over");
  assert.equal(ageGroup([14, 19], 14), null);
});
test("only nutrient links select a nutrient", () => {
  assert.equal(nutrientInHash("#nutrients:VITD"), "VITD");
  assert.equal(nutrientInHash("#nutrients"), undefined);
  assert.equal(nutrientInHash("#nutrients:<b>"), undefined);
});
