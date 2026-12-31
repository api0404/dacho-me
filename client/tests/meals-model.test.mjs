import assert from "node:assert/strict";
import test from "node:test";
import { draftFromEntries, draftFromMeal, entryProblem, flexibleItems, mealProblem, mealRequest, newItem, releaseFollowers, setMode, setQuantity } from "../src/features/nutrition/meals.ts";
import { addItem, adjustable, adjustRequest, draftFromPlan, goalRequest, logRequest, planAmount, planFromMeal, planGroups, planMisses, planOptions, planTotals, readyItems, removeItem, restoreOptions, setAmount, suggestRequest, swapItem, toggleLock } from "../src/features/nutrition/plans.ts";
import { entryGroups } from "../src/features/nutrition/types.ts";

const macros = (kcal, protein, carbs, fat) => ({ kcal, protein, carbs, fat });
const item = (position, name, values, quantity, rule = {}) => ({ position, foodId: "food-" + position, name, brand: "", unit: "g", foodUnit: "g", amountPerPiece: null, macros: macros(...values), quantity,
  mode: "fixed", minimum: null, maximum: null, step: null, follows: null, ...rule });
const pan = { id: "pan", name: "Rice pan", notes: "", effort: "quick", revision: "r", totals: null, items: [
  item(0, "Minced beef", [294, 18, 0, 25], 400),
  item(1, "Rice", [360, 7, 80, 0.7], 200, { mode: "flexible", minimum: 100, maximum: 300, step: 10 }),
  item(2, "Honey", [304, 0.3, 82, 0], 40, { mode: "flexible", minimum: 20, maximum: 60, step: 5 }),
  item(3, "Soy sauce", [66, 6.3, 5.47, 0.88], 45, { unit: "ml", foodUnit: "ml", mode: "follows", follows: 2 })] };
const food = (id, values = [100, 5, 10, 4], more = {}) => ({ id, name: "Food " + id, unit: "g", macros: macros(...values), amountPerPiece: null, ...more });
const entry = (id, foodId, quantity, more = {}) => ({ id, foodId, name: "Entry " + id, quantity, unit: "g", ...more });

const items = () => planFromMeal(pan).items;
const amounts = plan => plan.map(value => value.quantity);

test("a plan starts with the saved amounts and says what is missing", () => {
  const plan = planFromMeal(pan);
  assert.deepEqual([plan.meals[0].mealId, plan.name, amounts(plan.items)], ["pan", "Rice pan", [400, 200, 40, 45]]);
  assert.deepEqual(plan.items[1].range, { minimum: 160, maximum: 240, step: 10 });
  assert.equal(Math.round(planTotals(plan.items).kcal), 2047);
  assert.deepEqual(planMisses(plan.items, macros(1600, 150, 120, 60)), ["448 kcal too much", "62 g protein short", "42 g fat too much"]);
  assert.deepEqual(planMisses(plan.items, macros(2100, 90, 190, 100)), []);
});

test("an amount set by hand is locked and moves only what scales with it", () => {
  const changed = setAmount(items(), 2, 20);
  assert.deepEqual([amounts(changed), changed[2].locked, changed[3].locked], [[400, 200, 20, 23], true, false]);
  assert.deepEqual(amounts(setAmount(changed, 2, null)), [400, 200, null, 23]);
  assert.equal(readyItems(setAmount(changed, 2, null)), false);
  assert.deepEqual(amounts(setAmount(setAmount(items(), 3, 50), 2, 20)), [400, 200, 20, 50]);
  assert.equal(items()[0].locked, true, "an ingredient that never changes starts locked");
  const free = toggleLock(items(), 0)[0];
  assert.deepEqual([free.locked, free.range], [false, { minimum: 320, maximum: 480, step: 10 }]);
  assert.equal(adjustable(items().map(value => ({ ...value, locked: true }))), false);
});

test("foods can be added, swapped and removed for one plan", () => {
  const egg = food("egg", [143, 12, 1, 10], { amountPerPiece: 60, suggested: 120 });
  const more = addItem(items(), egg, "pan");
  assert.deepEqual([more[4].foodId, more[4].quantity, more[4].locked, more[4].snack], ["egg", 120, true, false]);
  const without = removeItem(more, 1);
  assert.deepEqual(without.map(value => value.follows), [null, null, 1, null], "positions move along");
  const lone = removeItem(items(), 2);
  assert.deepEqual([lone[2].follows, lone[2].locked, lone[2].quantity], [null, true, 45]);
  const swapped = swapItem(items(), 2, egg);
  assert.deepEqual([swapped[2].foodId, swapped[3].follows, swapped[3].locked], ["egg", null, true]);
  assert.deepEqual(items().length, 4, "nothing is changed in place");
});

test("amounts are shown and logged in pieces when a food has a piece size", () => {
  const counted = { ...items()[0], amountPerPiece: 17, quantity: 51 };
  assert.deepEqual([planAmount(counted), planAmount({ ...counted, quantity: 17 }), planAmount({ ...counted, quantity: 40 }), planAmount(items()[1])],
    ["3 pieces · 51 g", "1 piece · 17 g", "≈ 2.4 pieces · 40 g", "200 g"]);
  assert.deepEqual(logRequest([counted, { ...counted, quantity: 40 }]), [{ foodId: "food-0", unit: "g", quantity: 51, pieces: 3, mealId: "pan" }, { foodId: "food-0", unit: "g", quantity: 40, pieces: null, mealId: "pan" }]);
  assert.deepEqual(Object.keys(adjustRequest(items())[0]), ["foodId", "unit", "quantity", "savedQuantity", "range", "follows", "snack", "mealId", "locked"]);
});

test("options belong to one day, and an own target replaces what is left", () => {
  const options = { ...planOptions("2026-01-05"), mealsLeft: 2, plannedKcal: 300, effort: "quick", excluded: ["a"] };
  assert.deepEqual(suggestRequest(options), { day: "2026-01-05", mealsLeft: 2, plannedKcal: 300, effort: "quick", excludeFoodIds: ["a"] });
  assert.deepEqual(goalRequest("2026-01-05", { ...options, target: 700 }), { day: "2026-01-05", target: 700 });
  assert.deepEqual(goalRequest("2026-01-04", options), { day: "2026-01-04" });
  assert.deepEqual(restoreOptions(JSON.parse(JSON.stringify(options)), "2026-01-05"), options);
  assert.deepEqual(restoreOptions(options, "2026-01-06"), planOptions("2026-01-06"));
  assert.deepEqual(restoreOptions({ day: "2026-01-05", mealsLeft: 99, target: "x", effort: "no", excluded: 3 }, "2026-01-05"), planOptions("2026-01-05"));
});

test("a plan becomes a meal without its snacks and keeps the known rules", () => {
  const egg = food("egg"), snack = { ...items()[0], foodId: "nuts", snack: true };
  const plan = [...setAmount(items(), 1, 320), snack];
  const draft = draftFromPlan(addItem(plan, egg, "pan"), new Map([["egg", egg]]), pan);
  const { body } = mealRequest(draft);
  assert.equal(body.effort, "quick");
  assert.deepEqual(body.items.map(value => [value.foodId, value.mode, value.quantity]),
    [["food-0", "fixed", 400], ["food-1", "flexible", 320], ["food-2", "flexible", 40], ["food-3", "follows", 45], ["egg", "fixed", 100]]);
  assert.deepEqual([body.items[1].minimum, body.items[1].maximum], [100, 320], "limits widen to the new amount");
  const alone = draftFromPlan(removeItem(items(), 2), new Map(), pan);
  assert.equal(mealRequest(alone).body.items[2].mode, "fixed");
});

test("entries of one logged meal form a group", () => {
  const logged = (id, mealId, createdAt, mealName = "Pan") => ({ id, mealId, createdAt, mealName });
  const groups = entryGroups([logged("a", "m", "1"), logged("b", "m", "1"), logged("c", null, "2"), logged("d", "m", "3"), { id: "old" }]);
  assert.deepEqual(groups.map(group => [group.name, group.entries.map(value => value.id)]), [["Pan", ["a", "b"]], [null, ["c"]], ["Pan", ["d"]], [null, ["old"]]]);
});

test("a plan of two meals is shown and logged by meal", () => {
  const one = items().slice(0, 2), two = one.map(value => ({ ...value, mealId: "bowl" })), snack = { ...one[0], foodId: "nuts", snack: true, mealId: null };
  const meals = [{ mealId: "pan", name: "Pan" }, { mealId: "bowl", name: "Bowl" }], plan = [...one, ...two, snack];
  const shape = groups => groups.map(group => [group.mealId, group.name, group.rows.map(row => row.index)]);
  assert.deepEqual(shape(planGroups(meals, plan)), [["pan", "Pan", [0, 1]], ["bowl", "Bowl", [2, 3]], [null, "Snacks", [4]]]);
  const more = addItem(plan, food("egg"), null);
  assert.deepEqual(shape(planGroups(meals, more)).at(-1), [null, "With both", [4, 5]]);
  assert.deepEqual(shape(planGroups(meals, removeItem(removeItem(plan, 0), 0))).map(group => group[1]), ["Bowl", "Snacks"], "nothing is left of a meal");
  assert.deepEqual(shape(planGroups([meals[0]], one)), [[null, "", [0, 1]]], "one meal needs no heading");
  assert.equal(swapItem(plan, 2, food("egg"))[2].mealId, "bowl");
  assert.deepEqual(logRequest(more).map(value => value.mealId), ["pan", "pan", "bowl", "bowl", null, null]);
  // Both meals are created at once and can come back mixed up.
  const logged = (id, mealId) => ({ id, mealId, createdAt: "1", mealName: mealId });
  assert.deepEqual(entryGroups([logged("a", "pan"), logged("b", "bowl"), logged("c", null), logged("d", "pan"), logged("e", "bowl")]).map(group => [group.name, group.entries.map(value => value.id)]),
    [["pan", ["a", "d"]], ["bowl", ["b", "e"]], [null, ["c"]]]);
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
  assert.match(mealRequest({ name: "", notes: "", effort: "normal", items: [] }).problem, /at least one/);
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
