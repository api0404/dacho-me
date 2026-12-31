import assert from "node:assert/strict";
import test from "node:test";
import { defaultRange, defaultRules, fitMeal, macroType, mealTotals, missesOf, piecesIn, planRange } from "../dist/src/domains/nutrition/meal-fit.js";

const values = ([kcal, protein, carbs, fat]) => ({ kcal, protein, carbs, fat });
const fixed = (macros, quantity) => ({ macros: values(macros), quantity, mode: "fixed" });
const flexible = (macros, quantity, minimum, maximum, step) => ({ macros: values(macros), quantity, mode: "flexible", minimum, maximum, step });
const follows = (macros, quantity, index) => ({ macros: values(macros), quantity, mode: "follows", follows: index });
const bowl = [
  flexible([75, 9.8, 4.5, 2], 500, 300, 1000, 10),
  flexible([60, 0.8, 13.4, 0.4], 400, 200, 600, 10),
  flexible([304, 0.3, 82, 0], 45, 0, 80, 5),
  flexible([45, 0.7, 10.3, 0.1], 500, 0, 1000, 50),
];
const pan = [
  fixed([294, 18, 0, 25], 400),
  flexible([360, 7, 80, 0.7], 200, 100, 300, 10),
  flexible([304, 0.3, 82, 0], 40, 20, 60, 5),
  follows([66, 6.3, 5.47, 0.88], 45, 2),
  flexible([143, 12.6, 0.7, 9.5], 100, 0, 200, 50),
];

const fit = (items, target) => {
  const amounts = fitMeal(items, values(target));
  const totals = mealTotals(items, amounts);
  const difference = Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, value - values(target)[key]]));
  return { amounts, misses: missesOf(difference) };
};

for (const [name, items, target, amounts, misses] of [
  ["bowl", bowl, [1500, 80, 240, 24], [790, 480, 60, 900], []],
  ["bowl", bowl, [3500, 180, 500, 80], [1000, 600, 80, 1000], ["1697 kcal short", "70 g protein short"]],
  ["pan", pan, [2000, 90, 200, 100], [400, 170, 40, 45, 50], []],
  ["pan", pan, [2400, 110, 260, 105], [400, 250, 45, 51, 100], []],
  ["pan", pan, [1000, 60, 120, 30], [400, 100, 20, 23, 0], ["612 kcal too much", "71 g fat too much"]],
])
  test(`reference result: ${name} for ${target[0]} kcal`, () => {
    assert.deepEqual(fit(items, target), { amounts, misses });
    assert.deepEqual(fit(items, target), { amounts, misses }, "the same input gives the same result");
  });

test("good enough ends exactly at its limits", () => {
  assert.deepEqual(missesOf(values([100, -20, 0, 15])), []);
  assert.deepEqual(missesOf(values([-100, 80, 300, -60])), [], "more protein and less fat never matter");
  assert.deepEqual(missesOf(values([-100.4, -20.1, 0, 15.1])), ["101 kcal short", "21 g protein short", "16 g fat too much"]);
});

test("one plan moves an ingredient by a fifth, or at least one step", () => {
  const range = (quantity, minimum, maximum, step) => planRange(quantity, { minimum, maximum, step });
  assert.deepEqual(range(200, 100, 300, 10), { minimum: 160, maximum: 240, step: 10 });
  assert.deepEqual(range(100, 0, 200, 50), { minimum: 50, maximum: 150, step: 50 });
  assert.deepEqual(range(200, 190, 210, 10), { minimum: 190, maximum: 210, step: 10 }, "its own limits are narrower");
  assert.deepEqual(range(200, 200, 300, 60), { minimum: 200, maximum: 260, step: 60 }, "no room below");
  assert.deepEqual(range(45, 0, 80, 20), { minimum: 40, maximum: 60, step: 20 }, "the saved amount is not on a step");
  assert.equal(range(100, 100, 120, 50), null, "the step does not fit");
});

test("pieces and the rich macro are only named when they are clear", () => {
  assert.deepEqual([piecesIn(51, 17), piecesIn(30, 60), piecesIn(50, 17), piecesIn(51, null), piecesIn(0, 17)], [3, 0.5, null, null, null]);
  assert.deepEqual([[400, 40, 40, 9], [400, 10, 80, 5], [500, 15, 20, 40], [500, 25, 55, 20], [0, 0, 0, 0]].map(item => macroType(values(item))),
    ["protein", "carbs", "fat", null, null]);
  assert.equal(macroType(null), null);
});

test("a meal without flexible ingredients keeps its amounts", () => {
  const items = [fixed([100, 10, 10, 2], 250), fixed([50, 1, 10, 0], 100)];
  assert.deepEqual(fit(items, [310, 20, 30, 5]), { amounts: [250, 100], misses: [] });
  assert.deepEqual(fit(items, [900, 20, 30, 5]).misses, ["600 kcal short"]);
});

test("small followers keep one decimal and follow their ingredient", () => {
  const items = [flexible([400, 0, 100, 0], 100, 0, 300, 50), follows([0, 0, 0, 0], 3, 0)];
  assert.deepEqual(fit(items, [600, 0, 150, 0]).amounts, [150, 4.5]);
});

test("amounts stay on their step and inside their limits", () => {
  let seed = 7;
  const random = (from, to) => { seed = (seed * 16807) % 2147483647; return from + (seed / 2147483647) * (to - from); };
  for (let run = 0; run < 150; run++) {
    const items = Array.from({ length: 1 + Math.floor(random(0, 4)) }, () => {
      const step = [0.1, 1, 7, 50][Math.floor(random(0, 4))], minimum = Math.round(random(0, 20)) * step;
      // Neither the saved amount nor the maximum has to be on a step.
      const maximum = minimum + random(1.5, 40) * step;
      return flexible([random(0, 900), random(0, 50), random(0, 80), random(0, 90)], random(minimum || 0.01, maximum), minimum, maximum, step);
    });
    const amounts = fitMeal(items, values([random(1, 3000), random(0, 200), random(0, 400), random(0, 120)]));
    amounts.forEach((amount, index) => {
      const { minimum, maximum, step } = items[index], steps = (amount - minimum) / step;
      assert.ok(amount >= minimum - 1e-6 && amount <= maximum + 1e-6, `${amount} outside ${minimum}–${maximum}`);
      assert.ok(Math.abs(steps - Math.round(steps)) < 1e-4, `${amount} is off its step ${step}`);
    });
  }
});

test("defaults cover half to one and a half times the logged amount", () => {
  assert.deepEqual(defaultRange(45), { minimum: 23, maximum: 68, step: 1 });
  assert.deepEqual(defaultRange(200), { minimum: 100, maximum: 300, step: 5 });
  assert.deepEqual(defaultRange(500), { minimum: 250, maximum: 750, step: 10 });
  assert.deepEqual(defaultRange(800), { minimum: 400, maximum: 1200, step: 50 });
  assert.deepEqual(defaultRange(120, 60), { minimum: 60, maximum: 180, step: 60 });
  for (const [quantity, piece] of [[0.3], [1], [0.01], [30, 60], [61], [473], [601]]) {
    const { minimum, maximum } = defaultRange(quantity, piece);
    assert.ok(minimum <= quantity && quantity <= maximum && minimum < maximum && minimum >= 0, `${quantity}: ${minimum}–${maximum}`);
  }
});

test("only the six ingredients with the most calories start as flexible", () => {
  const rules = defaultRules([50, 10, 300, 20, 400, 60, 70, 80].map(kcal => ({ quantity: 100, kcal })));
  assert.deepEqual(rules.map(rule => rule.mode), ["flexible", "fixed", "flexible", "fixed", "flexible", "flexible", "flexible", "flexible"]);
});
