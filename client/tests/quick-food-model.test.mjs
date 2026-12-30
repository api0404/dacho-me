import assert from "node:assert/strict";
import test from "node:test";
import { firstAmount, quickFoods, shortFoodName } from "../src/features/home/quickFood.ts";

const make = (name, more) => ({ id: name, name, unit: "g", favorite: false, uses: 0, portions: [], typical: null, suggested: null, amountPerPiece: null,
  macros: { kcal: 100, protein: 1, carbs: 1, fat: 1 }, ...more });
const names = foods => quickFoods(foods).map(food => food.name);

test("shortcuts follow use, whether a food is a favorite or not", () => {
  assert.deepEqual(names([make("Butter", { favorite: true, uses: 13 }), make("Banana", { uses: 22 }), make("Dates", { favorite: true, uses: 43 }), make("Unused")]),
    ["Dates", "Banana", "Butter"]);
});
test("favorites only fill places that use leaves over", () => {
  const favorites = ["A", "B", "C"].map(name => make(name, { favorite: true }));
  assert.deepEqual(names([...favorites, make("Z", { uses: 1 })]), ["Z", "A", "B", "C"]);
  const used = Array.from({ length: 6 }, (_, i) => make("Used " + i, { uses: 9 - i }));
  assert.deepEqual(names([...favorites, ...used]), used.slice(0, 5).map(food => food.name));
  assert.deepEqual(names([make("No unit", { unit: null, uses: 5 })]), []);
});
test("names lose brand and details unless two foods would read the same", () => {
  const yogurt = make("Greek yogurt 2 % – Fixture"), dry = make("Rice (dry)"), cooked = make("Rice (cooked)"), hyphen = make("Bio-Milk");
  assert.equal(shortFoodName(yogurt.name, [yogurt, dry]), "Greek yogurt 2 %");
  assert.equal(shortFoodName(dry.name, [yogurt, dry]), "Rice");
  assert.equal(shortFoodName(dry.name, [dry, cooked]), "Rice (dry)");
  assert.equal(shortFoodName(hyphen.name, [hyphen]), "Bio-Milk");
  assert.equal(shortFoodName("(x)", []), "(x)");
});
test("the first amount is the one logged most often, never an invented one", () => {
  assert.deepEqual(firstAmount(make("a", { portions: [{ quantity: 140 }, { quantity: 90 }], suggested: 125 })), { unit: "base", value: 140 });
  assert.deepEqual(firstAmount(make("b", { amountPerPiece: 60, portions: [{ pieces: 2 }] })), { unit: "piece", value: 2 });
  assert.deepEqual(firstAmount(make("c", { portions: [{ pieces: 2 }], suggested: 50 })), { unit: "base", value: 50 }, "a piece without a weight cannot be logged");
  assert.equal(firstAmount(make("d")), undefined);
});
