import assert from "node:assert/strict";
import test from "node:test";
import { defaultSnackPortion, planRange, snackAmounts } from "../dist/src/domains/nutrition/meal-fit.js";
import { adjustPlan, habit, suggestPlans } from "../dist/src/domains/nutrition/meal-plan.js";

const values = ([kcal, protein, carbs, fat]) => ({ kcal, protein, carbs, fat });
const item = (foodId, macros, quantity, options = {}) => ({ foodId, name: foodId, unit: "g", macros: values(macros), amountPerPiece: null,
  quantity, savedQuantity: quantity, range: null, follows: null, snack: false, mealId: null, locked: true, ...options });
const flexible = (foodId, macros, quantity, step = 10) => item(foodId, macros, quantity,
  { locked: false, range: planRange(quantity, { minimum: 0, maximum: quantity * 2, step }) });
const meal = (id, items, options = {}) => ({ id, name: id, effort: "normal", uses: 0, daysAgo: null, items: items.map(entry => ({ ...entry, mealId: id })), ...options });
const snack = (foodId, macros, minimum, quantity, maximum, step) => item(foodId, macros, quantity, { snack: true, locked: false, range: { minimum, maximum, step } });
const rice = [360, 7, 80, 1], beef = [200, 20, 0, 13], oil = [900, 0, 0, 100];
const bowl = (id = "bowl", options) => meal(id, [flexible("rice", rice, 100), flexible("beef", beef, 200)], options);
const nuts = snack("nuts", [600, 20, 15, 50], 20, 30, 50, 10);
const drink = (...args) => ({ ...snack(...args), unit: "ml" });
const juice = drink("juice", [45, 1, 10, 0], 100, 200, 300, 50);
const suggest = (meals, snacks, target, options = {}) => suggestPlans(meals, snacks, values(target), { lastMeal: true, ...options });
const ids = plan => plan.meals.map(meal => meal.mealId).join("+");
const snacksOf = plan => plan.items.filter(entry => entry.snack).map(entry => entry.foodId).sort();
const amounts = plan => Object.fromEntries(plan.items.map(entry => [entry.foodId, entry.quantity]));

test("a meal that is good enough gets no snack and hardly changes", async () => {
  const [plan] = await suggest([bowl()], [nuts, juice], [780, 48, 85, 28]);
  assert.deepEqual([plan.good, plan.misses, amounts(plan)], [true, [], { rice: 100, beef: 200 }]);
});

test("snacks fill what the meal cannot reach, at most three and never one of its foods", async () => {
  const [one] = await suggest([bowl()], [juice], [1100, 50, 130, 35]);
  assert.ok(one.good && one.items.some(entry => entry.foodId === "juice" && entry.snack));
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
  assert.deepEqual((await suggest(good, [], target)).map(plan => ids(plan)), ["often", "yesterday", "quick"]);
  assert.ok(habit(good[3]) > habit(good[0]));
  const heavy = meal("heavy", [item("oil", oil, 150)], { uses: 50, daysAgo: 20 }), light = meal("light", [item("rice", rice, 150)], { uses: 50, daysAgo: 20 });
  const plans = await suggest([heavy, light, good[0]], [], target);
  assert.deepEqual(plans.map(plan => [ids(plan), plan.good]), [["never", true], ["light", false], ["heavy", false]]);
  assert.deepEqual(plans[1].misses, ["260 kcal short", "40 g protein short"]);
  assert.deepEqual(plans[2].misses, ["550 kcal too much", "50 g protein short", "120 g fat too much"]);
  assert.equal((await suggest([bowl()], [], target)).length, 1, "a meal is suggested once");
  assert.deepEqual(await suggest([], [nuts], target), []);
});

test("with more meals to come the saved size is compared without snacks", async () => {
  const large = meal("large", [flexible("rice", rice, 300)]), small = meal("small", [flexible("rice", rice, 150)]);
  const plans = await suggest([large, small], [nuts], [560, 30, 100, 10], { lastMeal: false });
  assert.deepEqual(plans.map(plan => [ids(plan), plan.good, amounts(plan)]), [["small", true, { rice: 150 }], ["large", false, { rice: 300 }]]);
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

test("rule 1: a snack stays within its own portion, in whole pieces if it has any", () => {
  const usual = (unit, kcal, amountPerPiece = null) => { const { minimum, maximum } = defaultSnackPortion({ unit, kcal, amountPerPiece }); return [minimum, maximum]; };
  assert.deepEqual(usual("ml", 45), [200, 500], "at most 500 ml");
  assert.deepEqual(usual("g", 50), [75, 200], "at most 200 g");
  assert.deepEqual(usual("g", 600), [20, 40], "at most 250 kcal");
  assert.deepEqual(usual("g", 400, 17), [17, 51], "whole pieces");
  assert.deepEqual(usual("g", 500, 100), [100, 100], "at least one piece, even above 250 kcal");
  assert.deepEqual(usual("ml", 0), [200, 500]);
  for (const unit of ["g", "ml"])
    for (const kcal of [1, 30, 90, 250, 400, 900, 1000]) {
      const [minimum, maximum] = usual(unit, kcal);
      assert.ok(minimum >= 5 && minimum <= maximum && maximum <= (unit === "g" ? 200 : 500) && maximum * kcal <= 25_000, `${kcal} per ${unit}`);
    }
  const range = (minimum, maximum, unit = "g", amountPerPiece = null) => snackAmounts({ minimum, maximum }, { unit, amountPerPiece });
  assert.deepEqual(range(200, 500, "ml"), { quantity: 350, range: { minimum: 200, maximum: 500, step: 50 } });
  assert.deepEqual(range(20, 90, "g", 25), { quantity: 50, range: { minimum: 25, maximum: 75, step: 25 } });
  assert.deepEqual(range(30, 40, "g", 25), { quantity: 35, range: { minimum: 30, maximum: 40, step: 5 } }, "no whole piece fits");
  assert.deepEqual(range(60, 60), { quantity: 60, range: null }, "one amount only");
  assert.deepEqual(range(10, 13), { quantity: 13, range: { minimum: 10, maximum: 13, step: 3 } });
});

test("rule 2: up to three snacks, one drink, and no more of them than needed", async () => {
  const bar = snack("bar", [400, 10, 60, 10], 50, 50, 100, 50), milk = drink("milk", [60, 3, 5, 3], 100, 200, 300, 50), fruit = snack("fruit", [60, 1, 14, 0], 100, 150, 200, 50);
  const [filled] = await suggest([bowl()], [milk, juice, nuts, bar, fruit], [3000, 100, 300, 100]);
  assert.equal(snacksOf(filled).length, 3);
  assert.equal(filled.items.filter(entry => entry.snack && entry.unit === "ml").length, 1);
  assert.match(filled.misses[0], /^\d+ kcal short$/);
  // One bar is enough; a second snack would only come closer.
  const [one] = await suggest([bowl()], [milk, juice, nuts, bar, fruit], [1130, 50, 160, 40]);
  assert.deepEqual([one.good, snacksOf(one).length], [true, 1]);
  // The same meal habits: the plan with fewer snacks comes first.
  const small = meal("a-small", [flexible("rice", rice, 90), flexible("beef", beef, 100)]), large = meal("b-large", [flexible("oats", rice, 220), flexible("fish", beef, 160)]);
  const plans = await suggest([small, large], [bar], [1100, 50, 180, 30]);
  assert.deepEqual(plans.map(plan => [ids(plan), plan.good, snacksOf(plan).length]), [["b-large", true, 0], ["a-small", true, 1]]);
});

test("rule 3: two meals are combined when one with snacks is still too short", async () => {
  const pasta = meal("pasta", [flexible("pasta", [360, 12, 72, 2], 150), item("beef", beef, 50)]);
  const target = [1350, 75, 200, 40];
  const [plan, ...others] = await suggest([bowl(), pasta], [], target);
  assert.deepEqual([ids(plan), plan.name, plan.good], ["bowl+pasta", "bowl + pasta", true]);
  assert.deepEqual(plan.items.map(entry => [entry.foodId, entry.mealId]), [["rice", "bowl"], ["beef", "bowl"], ["pasta", "pasta"], ["beef", "pasta"]]);
  assert.ok(others.every(other => !other.good && other.meals.length === 1));
  // Shared snacks belong to neither meal; those of one meal are part of it.
  const [shared] = await suggest([bowl(), pasta], [juice], [1800, 80, 290, 45]);
  assert.deepEqual([ids(shared), shared.items.find(entry => entry.snack)?.mealId], ["bowl+pasta", null]);
  const [single] = await suggest([bowl()], [juice], [1100, 50, 130, 35]);
  assert.equal(single.items.find(entry => entry.snack).mealId, "bowl");
  // Not needed, not possible, and not for a normal meal.
  assert.ok((await suggest([bowl(), pasta], [], [780, 48, 85, 28])).every(other => other.meals.length === 1), "one meal is enough");
  const twin = meal("twin", [flexible("rice", rice, 150)]);
  assert.ok((await suggest([meal("base", [flexible("rice", rice, 120)]), twin], [], [960, 20, 210, 5])).every(other => other.meals.length === 1), "the same main ingredient");
  assert.ok((await suggest([bowl(), pasta], [], target, { lastMeal: false })).every(other => other.meals.length === 1));
  // Another pair is preferred to one that repeats a meal.
  const more = [bowl(), pasta, meal("potato", [flexible("potato", [80, 2, 17, 0], 600), item("chicken", [150, 30, 0, 3], 150)]), meal("bread", [flexible("bread", [250, 9, 48, 2], 200), item("ham", [110, 20, 1, 3], 120)])];
  const pairs = (await suggest(more, [], target)).filter(other => other.good);
  assert.ok(pairs.length >= 2);
  assert.equal(new Set(pairs.slice(0, 2).flatMap(other => other.meals.map(entry => entry.mealId))).size, 4);
});

test("rule 4: without calories left there is no plan", async () => {
  assert.deepEqual(await suggest([bowl()], [nuts], [0, 40, 0, 10]), []);
  assert.deepEqual(await suggest([bowl()], [], [0, 40, 0, 10], { lastMeal: false, locked: [item("oil", oil, 10)] }), []);
});

test("rule 5: locked foods keep their amount and the rest is fitted around them", async () => {
  const pan = meal("pan", [flexible("rice", rice, 200), item("soy", [60, 6, 5, 0], 40, { locked: false, follows: 0 }), flexible("beef", beef, 200)]);
  const target = [900, 60, 100, 30];
  const [inside] = await suggest([pan], [nuts], target, { locked: [item("rice", rice, 100)] });
  assert.deepEqual([amounts(inside).rice, amounts(inside).soy, inside.items[0].locked], [100, 20, true], "a locked ingredient may leave its limits");
  const bread = item("bread", [250, 8, 48, 2], 80), eaten = item("nuts", [600, 20, 15, 50], 30, { snack: true });
  const [extra] = await suggest([pan], [nuts], [1400, 75, 200, 50], { locked: [bread, eaten] });
  assert.deepEqual([amounts(extra).bread, amounts(extra).nuts, extra.items.filter(entry => entry.foodId === "nuts").length], [80, 30, 1]);
  assert.ok(extra.items.every(entry => entry.mealId === "pan"));
  assert.ok(amounts(extra).rice < 200 || amounts(extra).beef < 200, "the others make room");
  const [normal] = await suggest([pan], [nuts], [1100, 50, 150, 30], { lastMeal: false, locked: [bread] });
  assert.ok(normal.items.every(entry => !entry.snack) && amounts(normal).bread === 80 && amounts(normal).rice < 200);
  // A locked drink is the one drink.
  const [drunk] = await suggest([bowl()], [drink("milk", [60, 3, 5, 3], 100, 200, 300, 50)], [3000, 100, 300, 100], { locked: [{ ...juice, locked: true, range: null }] });
  assert.deepEqual(snacksOf(drunk), ["juice"]);
  // A locked food of both meals would have to be split.
  const other = meal("other", [flexible("pasta", [360, 12, 72, 2], 150), item("beef", beef, 50)]);
  assert.ok((await suggest([bowl(), other], [], [1350, 75, 200, 40], { locked: [item("beef", beef, 150)] })).every(plan => plan.meals.length === 1));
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
  // All pairs of meals are looked at as well.
  const start = performance.now();
  await suggest(meals, snacks, [4500, 200, 550, 130]);
  console.log(`# with pairs ${(performance.now() - start).toFixed(0)} ms`);
  assert.ok(performance.now() - start < 300);
});
