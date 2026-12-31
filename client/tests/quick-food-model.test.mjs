import assert from "node:assert/strict";
import test from "node:test";
import { chosenFoods, quickFoods, shortFoodName } from "../src/features/home/quickFood.ts";
import { amountScale, firstAmount, fitScale, otherUnit, scaleOffset, scaleValue } from "../src/features/nutrition/amount-scale.ts";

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
test("the scale is fine for small amounts, coarse for large ones, and marks what was logged", () => {
  const dates = amountScale(make("dates", { amountPerPiece: 9, portions: [{ quantity: 81 }, { quantity: 200 }, { pieces: 20 }] }), "base");
  assert.deepEqual([dates.step, dates.max, dates.marks], [5, 400, [81, 200]]);
  assert.equal(amountScale(make("butter", { portions: [{ quantity: 20 }] }), "base").step, 1);
  assert.equal(amountScale(make("juice", { unit: "ml", portions: [{ quantity: 1000 }] }), "base").step, 50);
  assert.equal(amountScale(make("yogurt", { portions: [{ quantity: 1000 }] }), "base").step, 10);
  assert.deepEqual(amountScale(make("new"), "base").marks, []);
  const pieces = amountScale(make("banana", { amountPerPiece: 120, portions: [{ pieces: 1 }, { quantity: 185 }] }), "piece");
  assert.deepEqual([pieces.step, pieces.marks], [0.5, [1]]);
  for (const scale of [dates, pieces]) assert.equal(scale.max % (scale.step * scale.major), 0, "it ends on a label");
});
test("a position gives the nearest tick, a mark beside it wins, and nothing is ever zero", () => {
  const scale = { step: 5, gap: 10, major: 10, max: 400, marks: [81] };
  assert.equal(scaleValue(scale, scaleOffset(scale, 140)), 140);
  assert.equal(scaleValue(scale, scaleOffset(scale, 141)), 140);
  assert.equal(scaleValue(scale, scaleOffset(scale, 80)), 81);
  assert.equal(scaleValue(scale, 0), 5);
  assert.equal(scaleValue(scale, 99_999), 400);
  assert.equal(scaleOffset(scale, 900), scaleOffset(scale, 400));
});
test("changing the unit keeps the amount and shows exactly what is logged", () => {
  const banana = make("banana", { amountPerPiece: 120 }), date = make("date", { amountPerPiece: 9 });
  assert.deepEqual(otherUnit(banana, { unit: "base", value: 185 }), { unit: "piece", value: 1.5 });
  assert.deepEqual(otherUnit(banana, { unit: "piece", value: 1.5 }), { unit: "base", value: 180 });
  assert.deepEqual(otherUnit(date, { unit: "base", value: 140 }), { unit: "piece", value: 16 });
  assert.deepEqual(otherUnit(date, { unit: "base", value: 1 }), { unit: "piece", value: 1 });
  assert.equal(otherUnit(make("butter"), { unit: "base", value: 20 }), undefined);
});
test("a card shows the chosen number of foods, or a fixed list in its own order", () => {
  const foods = Array.from({ length: 14 }, (_, i) => make("Food " + String(i).padStart(2, "0"), { uses: 20 - i }));
  const ids = choice => chosenFoods(foods, choice).map(food => food.id);
  assert.equal(ids().length, 5);
  assert.equal(ids({ source: "most-logged", count: 8 }).length, 8);
  assert.deepEqual(ids({ source: "most-logged", count: 2, foodIds: ["Food 09"] }), ["Food 00", "Food 01"], "a kept list waits until it is chosen");
  assert.deepEqual(ids({ source: "fixed", count: 2, foodIds: ["Food 09", "deleted", "Food 00", "Food 03"] }), ["Food 09", "Food 00", "Food 03"]);
  assert.deepEqual(ids({ source: "fixed" }), ids(), "an empty list falls back to the most logged foods");
  assert.deepEqual(ids({ source: "fixed", foodIds: ["deleted"] }), []);
});
test("a wide card spreads the ticks, a phone keeps them", () => {
  const juice = amountScale(make("juice", { unit: "ml", portions: [{ quantity: 1000 }] }), "base");
  assert.equal(fitScale(juice, 350), juice);
  const wide = fitScale(juice, 1246);
  assert.deepEqual(wide, { ...juice, gap: 31 });
  assert.equal(scaleValue(wide, scaleOffset(wide, 750)), 750);
  const banana = amountScale(make("banana", { amountPerPiece: 120, portions: [{ pieces: 1 }] }), "piece");
  assert.equal(fitScale(banana, 1246).gap, 120, "few ticks do not drift apart without limit");
});
