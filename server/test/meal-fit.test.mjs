import assert from "node:assert/strict";
import test from "node:test";
import { defaultRange, defaultRules, describeFit, fitMeal } from "../dist/src/domains/nutrition/meal-fit.js";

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

for (const [name, items, target, amounts, totals, status] of [
  ["bowl", bowl, [1500, 80, 240, 24], [830, 600, 45, 850], [1501.8, 92.2, 242.2, 19.9], "fits"],
  ["bowl", bowl, [3500, 180, 500, 80], [1000, 600, 80, 1000], [1803.2, 110, 294, 23.4], "below"],
  ["pan", pan, [2000, 90, 200, 100], [400, 190, 40, 45, 0], [2011.3, 88.3, 187.3, 101.7], "fits"],
  ["pan", pan, [2400, 110, 260, 105], [400, 280, 40, 45, 50], [2406.8, 100.9, 259.6, 107.1], "fits"],
  ["pan", pan, [1000, 60, 120, 30], [400, 100, 20, 22.5, 0], [1611.7, 80.5, 97.6, 100.9], "above"],
])
  test(`reference result: ${name} for ${target[0]} kcal`, () => {
    const result = fitMeal(items, values(target));
    assert.deepEqual(result.amounts, amounts);
    Object.values(result.totals).forEach((total, index) =>
      assert.ok(Math.abs(total - totals[index]) <= 0.1, `${total} instead of ${totals[index]}`));
    assert.equal(describeFit(items, values(target)).status, status);
    assert.deepEqual(fitMeal(items, values(target)), result, "the same input gives the same result");
  });

test("a poor fit names what is responsible", () => {
  const above = describeFit(pan, values([1000, 60, 120, 30]));
  assert.deepEqual(above.exceeding.map(item => [item.index, Math.round(item.kcal)]), [[0, 1176]]);
  assert.deepEqual(above.limits, [null, "minimum", "minimum", null, "minimum"]);
  assert.equal(above.amounts[3], 23, "followers are rounded to what can be weighed");
  assert.ok(Math.abs(above.difference.kcal - (above.totals.kcal - 1000)) < 1e-9);
  const below = describeFit(bowl, values([3500, 180, 500, 80]));
  assert.deepEqual(below.limits, ["maximum", "maximum", "maximum", "maximum"]);
  assert.deepEqual(below.exceeding, []);
  // The minimums, not the fixed ingredients, are too much here.
  const minimums = describeFit([fixed([100, 0, 0, 0], 100), flexible([400, 0, 100, 0], 200, 100, 300, 10)], values([300, 0, 50, 0]));
  assert.equal(minimums.status, "above");
  assert.deepEqual(minimums.exceeding, []);
});

test("without calories left the saved amounts come back", () => {
  const result = describeFit(pan, values([0, 20, 0, 0]));
  assert.equal(result.status, "no_calories_left");
  assert.deepEqual(result.amounts, [400, 200, 40, 45, 100]);
  assert.deepEqual(result.limits, [null, null, null, null, null]);
});

test("a meal without flexible ingredients keeps its amounts", () => {
  const items = [fixed([100, 10, 10, 2], 250), fixed([50, 1, 10, 0], 100)];
  const result = describeFit(items, values([310, 20, 30, 5]));
  assert.deepEqual(result.amounts, [250, 100]);
  assert.equal(result.status, "fits");
  assert.equal(describeFit(items, values([900, 20, 30, 5])).status, "below");
});

test("small followers keep one decimal and follow their ingredient", () => {
  const items = [flexible([400, 0, 100, 0], 100, 0, 300, 10), follows([0, 0, 0, 0], 3, 0)];
  const result = describeFit(items, values([600, 0, 150, 0]));
  assert.deepEqual(result.amounts, [150, 4.5]);
  assert.deepEqual(describeFit(items, values([440, 0, 110, 0])).amounts, [110, 3.3]);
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
    const { amounts } = fitMeal(items, values([random(1, 3000), random(0, 200), random(0, 400), random(0, 120)]));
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
