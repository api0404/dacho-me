import assert from "node:assert/strict";
import test from "node:test";
import { planRange } from "../dist/src/domains/nutrition/meal-fit.js";
import { adjustPlan, habit, snackPortion, suggestPlans } from "../dist/src/domains/nutrition/meal-plan.js";

const values = ([kcal, protein, carbs, fat]) => ({ kcal, protein, carbs, fat });
const item = (foodId, macros, quantity, options = {}) => ({ foodId, name: foodId, unit: "g", macros: values(macros), amountPerPiece: null,
  quantity, savedQuantity: quantity, range: null, follows: null, snack: false, locked: true, ...options });
const flexible = (foodId, macros, quantity, step = 10) => item(foodId, macros, quantity,
  { locked: false, range: planRange(quantity, { minimum: 0, maximum: quantity * 2, step }) });
const meal = (id, items, options = {}) => ({ id, name: id, effort: "normal", uses: 0, daysAgo: null, items, ...options });
const snack = (foodId, macros, minimum, quantity, maximum, step) => item(foodId, macros, quantity, { snack: true, locked: false, range: { minimum, maximum, step } });
const rice = [360, 7, 80, 1], beef = [200, 20, 0, 13], oil = [900, 0, 0, 100];
const bowl = (id = "bowl", options) => meal(id, [flexible("rice", rice, 100), flexible("beef", beef, 200)], options);
const nuts = snack("nuts", [600, 20, 15, 50], 20, 30, 50, 10);
const juice = snack("juice", [45, 1, 10, 0], 100, 200, 300, 50);
const suggest = (meals, snacks, target, options = {}) => suggestPlans(meals, snacks, values(target), { lastMeal: true, ...options });
const amounts = plan => Object.fromEntries(plan.items.map(entry => [entry.foodId, entry.quantity]));

test("a meal that is good enough gets no snack and hardly changes", async () => {
  const [plan] = await suggest([bowl()], [nuts, juice], [780, 48, 85, 28]);
  assert.deepEqual([plan.good, plan.misses, amounts(plan)], [true, [], { rice: 100, beef: 200 }]);
});

test("snacks fill what the meal cannot reach, at most two and never one of its foods", async () => {
  const [one] = await suggest([bowl()], [juice], [1100, 50, 130, 35]);
  assert.ok(one.good && one.items.some(entry => entry.foodId === "juice" && entry.snack));
  const [filled] = await suggest([bowl()], [nuts, juice, snack("bar", [400, 10, 60, 10], 50, 50, 100, 50)], [3000, 100, 300, 100]);
  assert.equal(filled.items.filter(entry => entry.snack).length, 2);
  assert.match(filled.misses[0], /^\d+ kcal short$/);
  const own = meal("own", [flexible("rice", rice, 100), item("nuts", [600, 20, 15, 50], 20)]);
  const [plan] = await suggest([own], [nuts], [900, 30, 90, 40]);
  assert.deepEqual(plan.items.map(entry => entry.foodId), ["rice", "nuts"]);
  assert.equal(plan.good, false);
});

test("ingredients move by a fifth at most, followers keep their ratio and fixed ones stay", async () => {
  const items = [flexible("rice", rice, 200), item("soy", [60, 6, 5, 0], 40, { locked: false, follows: 0 }), item("oil", oil, 10)];
  const [less] = await suggest([meal("pan", items)], [], [300, 10, 60, 5]);
  assert.deepEqual(amounts(less), { rice: 160, soy: 32, oil: 10 });
  const [more] = await suggest([meal("pan", items)], [], [2000, 90, 300, 60]);
  assert.deepEqual(amounts(more), { rice: 240, soy: 48, oil: 10 });
});

test("good plans rank by habit, the rest by how close they are", async () => {
  const good = [["never", {}], ["often", { uses: 12, daysAgo: 9 }], ["yesterday", { uses: 12, daysAgo: 1 }], ["quick", { effort: "quick" }]]
    .map(([id, options]) => bowl(id, options));
  const target = [800, 50, 90, 30];
  assert.deepEqual((await suggest(good, [], target)).map(plan => plan.mealId), ["often", "yesterday", "quick"]);
  assert.ok(habit(good[3]) > habit(good[0]));
  const heavy = meal("heavy", [item("oil", oil, 150)], { uses: 50, daysAgo: 20 }), light = meal("light", [item("rice", rice, 150)], { uses: 50, daysAgo: 20 });
  const plans = await suggest([heavy, light, good[0]], [], target);
  assert.deepEqual(plans.map(plan => [plan.mealId, plan.good]), [["never", true], ["light", false], ["heavy", false]]);
  assert.deepEqual(plans[1].misses, ["260 kcal short", "40 g protein short"]);
  assert.deepEqual(plans[2].misses, ["550 kcal too much", "50 g protein short", "120 g fat too much"]);
  assert.equal((await suggest([bowl()], [], target)).length, 1, "a meal is suggested once");
  assert.deepEqual(await suggest([], [nuts], target), []);
});

test("with more meals to come the saved size is compared without snacks", async () => {
  const large = meal("large", [flexible("rice", rice, 300)]), small = meal("small", [flexible("rice", rice, 150)]);
  const plans = await suggest([large, small], [nuts], [560, 30, 100, 10], { lastMeal: false });
  assert.deepEqual(plans.map(plan => [plan.mealId, plan.good, amounts(plan)]), [["small", true, { rice: 150 }], ["large", false, { rice: 300 }]]);
});

test("adjusting leaves locked amounts alone and fits the others", () => {
  const items = [{ ...flexible("rice", rice, 200), quantity: 50, locked: true }, item("soy", [60, 6, 5, 0], 40, { locked: false, follows: 0 }),
    flexible("beef", beef, 200), item("oil", oil, 5), { ...nuts, quantity: 20 }];
  const plan = adjustPlan(items, values([800, 60, 60, 50]));
  const result = amounts(plan);
  assert.deepEqual([result.rice, result.soy, result.oil], [50, 10, 5], "the follower keeps its ratio to a locked food");
  assert.ok(result.beef > 200 || result.nuts > 20);
  assert.ok(result.beef <= 240 && result.nuts <= 50);
  assert.equal(plan.good, true);
  const own = adjustPlan([items[0], { ...items[1], quantity: 25, locked: true }], values([800, 60, 60, 50]));
  assert.deepEqual(amounts(own), { rice: 50, soy: 25 });
});

test("snack portions come from habit but are never tiny", () => {
  const portion = (unit, low, middle, high, amountPerPiece = null) =>
    snackPortion({ unit, amountPerPiece, typical: null, portions: low === null ? null : { low, middle, high } });
  assert.deepEqual(portion("ml", 50, 200, 330), { quantity: 200, range: { minimum: 100, maximum: 300, step: 50 } });
  assert.deepEqual(portion("ml", 50, 50, 50), { quantity: 100, range: { minimum: 100, maximum: 150, step: 50 } });
  assert.deepEqual(portion("g", 17, 51, 85, 17), { quantity: 51, range: { minimum: 34, maximum: 85, step: 17 } });
  assert.deepEqual(portion("g", 60, 60, 60, 60), { quantity: 60, range: { minimum: 60, maximum: 120, step: 60 } }, "whole pieces, at least one");
  assert.deepEqual(portion("g", null), { quantity: 30, range: { minimum: 25, maximum: 35, step: 5 } });
  assert.deepEqual(snackPortion({ unit: "g", amountPerPiece: null, typical: 200, portions: null }).range, { minimum: 175, maximum: 225, step: 25 });
  for (const quantity of [0.5, 3, 11, 37, 88, 149, 151, 799])
    for (const unit of ["g", "ml"]) {
      const { quantity: usual, range } = portion(unit, quantity / 3, quantity, quantity * 1.4);
      assert.ok(range.minimum >= (unit === "ml" ? 100 : 10) && range.minimum <= usual && usual <= range.maximum && range.minimum < range.maximum, `${quantity} ${unit}`);
    }
});

test("ten meals with ten snacks are compared well below 300 ms", async () => {
  const meals = Array.from({ length: 10 }, (_, index) => meal("m" + index,
    Array.from({ length: 6 }, (_, at) => flexible(`f${index}-${at}`, [80 + 40 * at + index * 9, 2 + 3 * at, 10 + 5 * at, 1 + at], 60 + 20 * at, 5))));
  const snacks = Array.from({ length: 10 }, (_, index) => snack("s" + index, [50 + 45 * index, index, 8 + 3 * index, index], 20, 50, 120, 10));
  const target = [1900, 90, 220, 60];
  await suggest(meals, snacks, target);
  const times = [];
  for (let run = 0; run < 5; run++) {
    const start = performance.now();
    assert.equal((await suggest(meals, snacks, target)).length, 3);
    times.push(performance.now() - start);
  }
  const best = Math.min(...times);
  console.log(`# ${best.toFixed(0)} ms`);
  assert.ok(best < 300, `${best} ms`);
});
