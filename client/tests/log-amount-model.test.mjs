import assert from "node:assert/strict";
import test from "node:test";
import {
  amountText, baseAmount, caloriesOf, entryRequest, fullAmount, readAmount, unusualAmount, usualAmounts,
} from "../src/features/nutrition/log-amount.ts";

const macros = { kcal: 150, protein: 12, carbs: 1, fat: 10 };
const egg = { id: "egg", unit: "g", amountPerPiece: 60, typical: null, macros };
const dates = { id: "dates", unit: "g", amountPerPiece: null, typical: null, macros: { ...macros, kcal: 300 } };
const milk = { id: "milk", unit: "ml", amountPerPiece: null, typical: 200, macros: { ...macros, kcal: 60 } };
const base = value => ({ unit: "base", value }), piece = value => ({ unit: "piece", value });
const read = (text, food = egg) => readAmount(text, food).options;

test("a number without a unit is pieces and grams, never only one of them", () => {
  assert.deepEqual(read("2"), [piece(2), base(2)]);
  assert.deepEqual(read(" 150 ", dates), [piece(150), base(150)], "also when the piece size is unknown");
  assert.deepEqual(read("0,5"), [piece(0.5), base(0.5)]);
  assert.deepEqual(read(".5"), [piece(0.5), base(0.5)]);
  assert.deepEqual(read("2000"), [base(2000)], "no one counts 2000 pieces");
});
test("a unit decides, in German and English", () => {
  for (const text of ["150g", "150 g", "150 Gramm", "150 grams", "15 dag", "0,15 kg"]) assert.deepEqual(read(text), [base(150)], text);
  for (const text of ["2 Stück", "2 stk", "2 Stk.", "2x", "2 pieces", "2 pcs"]) assert.deepEqual(read(text), [piece(2)], text);
  for (const text of ["250 ml", "0.25 l", "2,5 dl", "25cl"]) assert.deepEqual(read(text, milk), [base(250)], text);
});
test("a thousands separator is not guessed", () => {
  assert.deepEqual(read("1.000 g"), [base(1), base(1000)]);
  assert.deepEqual(read("0.125 kg"), [base(125)]);
  assert.deepEqual(read("1.25 kg"), [base(1250)]);
});
test("other units, other text and impossible amounts give a reason instead of an amount", () => {
  for (const [text, food, problem] of [["100 ml", egg, /measured in g/], ["100 g", milk, /measured in ml/], ["2 cups", egg, /Unknown unit/],
    ["datteln", dates, /Enter a number/], ["-5", egg, /Enter a number/], ["1-2", egg, /Enter a number/], ["0", egg, /outside/], ["200000 g", egg, /outside/],
    ["5000 stk", egg, /outside/]]) {
    const result = readAmount(text, food);
    assert.deepEqual(result.options, [], text);
    assert.match(result.problem, problem, text);
  }
  assert.deepEqual(readAmount("  ", egg), { options: [] });
});
test("pieces need a known size", () => {
  assert.equal(baseAmount(egg, piece(2)), 120);
  assert.equal(baseAmount(dates, piece(3)), null);
  assert.equal(baseAmount(dates, piece(3), 8), 24);
  assert.equal(baseAmount(egg, piece(1), 8), 60, "a saved size wins");
  assert.equal(baseAmount(dates, base(30)), 30);
  assert.equal(caloriesOf(egg, 120), 180);
  assert.equal(amountText(piece(1), egg), "1 piece");
  assert.equal(fullAmount(piece(2), egg), "2 pieces ≈ 120 g");
  assert.equal(fullAmount(piece(3), dates), "3 pieces");
  assert.equal(fullAmount(base(250), milk), "250 ml");
});
test("usual amounts come from the log and the profile only", () => {
  assert.deepEqual(usualAmounts(dates), [], "nothing is made up");
  assert.deepEqual(usualAmounts(milk), [base(200)]);
  assert.deepEqual(usualAmounts(egg), [piece(1)]);
  assert.deepEqual(usualAmounts({ ...egg, portions: [{ pieces: 3 }, { quantity: 100 }, { pieces: 2 }] }),
    [piece(1), base(100), piece(2), piece(3)], "smallest first");
  assert.equal(usualAmounts({ ...milk, portions: [{ quantity: 100 }, { quantity: 150 }, { quantity: 200 }, { quantity: 300 }] }).length, 4);
  assert.deepEqual(usualAmounts({ ...dates, portions: [{ pieces: 3 }] }), [], "pieces without a size cannot be offered");
});
test("only clearly unusual amounts need a second look", () => {
  const oats = { ...dates, portions: [{ quantity: 80 }, { quantity: 120 }] };
  assert.equal(unusualAmount(oats, 360), undefined);
  assert.match(unusualAmount(oats, 361), /up to 120 g/);
  assert.match(unusualAmount({ ...egg, portions: [{ pieces: 3 }] }, 600), /up to 180 g/);
  assert.equal(unusualAmount(dates, 400), undefined);
  assert.match(unusualAmount({ ...dates, macros: { ...macros, kcal: 0 } }, 1001), /more than 1/);
  assert.match(unusualAmount({ ...dates, typical: 500, macros: { ...macros, kcal: 600 } }, 400), /2,400 kcal|2\.400 kcal/);
});
test("pieces are saved with their size and marked as estimated", () => {
  assert.deepEqual(entryRequest(egg, base(150), "2026-12-29"), { day: "2026-12-29", foodId: "egg", quantity: 150 });
  assert.deepEqual(entryRequest(egg, piece(2), "2026-12-29"), { day: "2026-12-29", foodId: "egg", pieces: 2, amountPerPiece: 60, estimated: true });
  assert.equal(entryRequest(dates, piece(3), "2026-12-29", 8).amountPerPiece, 8);
});
