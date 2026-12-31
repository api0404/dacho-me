import assert from "node:assert/strict";
import test from "node:test";
import { changeAmount, draftFromEntries, draftFromMeal, entryProblem, fitMessage, flexibleItems, mealProblem, mealRequest, newItem, releaseFollowers, setMode, setQuantity } from "../src/features/nutrition/meals.ts";

const macros = (kcal, protein, carbs, fat) => ({ kcal, protein, carbs, fat });
const item = (position, name, values, quantity, rule = {}) => ({ position, foodId: "food-" + position, name, brand: "", unit: "g", foodUnit: "g", macros: macros(...values), quantity,
  mode: "fixed", minimum: null, maximum: null, step: null, follows: null, ...rule });
const pan = { id: "pan", name: "Rice pan", notes: "", revision: "r", totals: null, items: [
  item(0, "Minced beef", [294, 18, 0, 25], 400),
  item(1, "Rice", [360, 7, 80, 0.7], 200, { mode: "flexible", minimum: 100, maximum: 300, step: 10 }),
  item(2, "Honey", [304, 0.3, 82, 0], 40, { mode: "flexible", minimum: 20, maximum: 60, step: 5 }),
  item(3, "Soy sauce", [66, 6.3, 5.47, 0.88], 45, { unit: "ml", foodUnit: "ml", mode: "follows", follows: 2 })] };
const food = (id, values = [100, 5, 10, 4], more = {}) => ({ id, name: "Food " + id, unit: "g", macros: macros(...values), amountPerPiece: null, ...more });
const entry = (id, foodId, quantity, more = {}) => ({ id, foodId, name: "Entry " + id, quantity, unit: "g", ...more });

test("a poor fit is stated in words", () => {
  assert.equal(fitMessage(pan, [400, 100, 20, 23], macros(1000, 60, 120, 30)), "612 kcal above your target. Minced beef alone has 1,176 kcal.");
  assert.equal(fitMessage(pan, [400, 200, 40, 45], macros(1600, 60, 120, 30)), "447 kcal above your target.");
  assert.equal(fitMessage(pan, [400, 300, 60, 68], macros(4000, 60, 120, 30)), "1,517 kcal below your target. The limits of this meal allow no more.");
  assert.equal(fitMessage(pan, [400, 200, 40, 45], macros(2500, 60, 120, 30)), "453 kcal below your target.");
  assert.equal(fitMessage(pan, [400, 200, 40, 45], macros(2060, 60, 120, 30)), "");
  assert.match(fitMessage(pan, [400, 200, 40, 45], macros(0, 60, 0, 0)), /No calories are left/);
});

test("an ingredient that scales follows a changed amount until it is set by hand", () => {
  assert.deepEqual(changeAmount(pan, [400, 200, 40, 45], new Set([2]), 2, 20), [400, 200, 20, 23]);
  assert.deepEqual(changeAmount(pan, [400, 200, 40, 45], new Set([2]), 2, 4), [400, 200, 4, 4.5]);
  assert.deepEqual(changeAmount(pan, [400, 200, 40, 50], new Set([2, 3]), 2, 20), [400, 200, 20, 50]);
  assert.deepEqual(changeAmount(pan, [400, 200, 40, 45], new Set([2]), 2, null), [400, 200, null, 45]);
});

test("a food that changed its unit is named and has to be entered again", () => {
  const milk = { ...pan, items: [item(0, "Milk", [64, 3, 5, 4], 200, { foodUnit: "ml" })] };
  assert.equal(mealProblem(pan), undefined);
  assert.match(mealProblem(milk), /^Milk is now measured in ml instead of g/);
  const draft = draftFromMeal(milk);
  assert.deepEqual([draft.items[0].unit, draft.items[0].quantity, draft.items[0].unitChanged], ["ml", null, true]);
  assert.match(mealRequest(draft).problem, /amount of Milk in ml/);
  setQuantity(draft.items[0], 250);
  assert.deepEqual(mealRequest(draft).body.items, [{ foodId: "food-0", unit: "ml", quantity: 250, mode: "fixed" }]);
});

test("a meal goes through the editor unchanged, also after an ingredient is removed", () => {
  const draft = draftFromMeal(pan);
  assert.deepEqual(mealRequest(draft).body.items[3], { foodId: "food-3", unit: "ml", quantity: 45, mode: "follows", follows: 2 });
  draft.items.splice(0, 1);
  releaseFollowers(draft.items);
  assert.equal(mealRequest(draft).body.items[2].follows, 1, "the position moves with the ingredient");
  draft.items.splice(1, 1);
  releaseFollowers(draft.items);
  assert.deepEqual(mealRequest(draft).body.items[1], { foodId: "food-3", unit: "ml", quantity: 45, mode: "fixed" });
  assert.match(mealRequest({ name: "", notes: "", items: [] }).problem, /at least one/);
});

test("rules start with usable limits, which follow the amount until they are changed", () => {
  const items = [newItem(food("a"), 100, true), newItem(food("b"), 50, false)];
  assert.deepEqual([items[0].minimum, items[0].maximum, items[0].step], [50, 150, 5]);
  setQuantity(items[0], 300);
  assert.deepEqual([items[0].minimum, items[0].maximum, items[0].step], [150, 450, 10]);
  items[0].minimum = 200;
  setQuantity(items[0], 100);
  assert.deepEqual([items[0].minimum, items[0].maximum], [200, 450]);
  assert.match(mealRequest({ name: "x", notes: "", items }).problem, /Food a must lie between/);
  setMode(items, items[1], "follows");
  assert.equal(items[1].follows, items[0].key);
  setMode(items, items[0], "fixed");
  assert.deepEqual([items[0].minimum, items[1].mode, items[1].follows], [null, "fixed", ""]);
  const many = Array.from({ length: 7 }, (_, index) => newItem(food("f" + index), 100, true));
  assert.equal(flexibleItems(many).length, 7);
  assert.match(mealRequest({ name: "x", notes: "", items: many }).problem, /At most 6/);
});

test("logged food becomes a draft, and entries without a usable food say why", () => {
  const foods = new Map([["a", food("a")], ["egg", food("egg", [143, 12, 1, 10], { amountPerPiece: 60 })], ["ml", food("ml", undefined, { unit: "ml" })], ["gap", food("gap", [100, null, 1, 1])]]);
  const entries = [entry(1, "a", 100), entry(2, "egg", 120, { loggedQuantity: { value: 2, unit: "piece" } }), entry(3, null, 50), entry(4, "gone", 50),
    entry(5, "a", null), entry(6, "ml", 50), entry(7, "gap", 50)];
  assert.deepEqual(entries.map(value => entryProblem(value, foods.get(value.foodId))), [undefined, undefined, "No food profile", "No food profile", "No amount",
    "Its food is now measured in ml", "Its food has no complete nutrition values"]);
  assert.deepEqual(draftFromEntries(entries, foods).items.map(value => [value.foodId, value.quantity, value.minimum, value.maximum, value.step]),
    [["a", 100, 50, 150, 5], ["egg", 120, 60, 180, 60]]);
});
