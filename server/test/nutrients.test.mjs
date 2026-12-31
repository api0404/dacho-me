import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { macroWarnings, readValue } from "../dist/src/domains/nutrition/components.js";
import { computeNutrients } from "../dist/src/domains/nutrition/nutrients.js";

const iron = { code: "FE", name: "Iron", unit: "mg" };
const component = (grams, values, name = "Reference") => ({ code: "C" + grams, grams, name, values });
const mapping = (foodId, components, extra = {}) => [foodId, { name: foodId, overrides: null, mapping: {
  foodId, unit: "g", status: "verified", revision: "r", components,
  food: { name: foodId, unit: "g", macros: { kcal: 100, protein: 0, carbs: 0, fat: 0 } }, ...extra,
} }];
const own = (value, status = "verified", code = "FE") => ({ code, value, status, source: "Label" });
const withOwn = ([foodId, food], nutrients, unit = "g") => [foodId, { ...food, overrides: { foodId, unit, revision: "r", food: { name: foodId }, nutrients } }];
const ownOnly = (foodId, nutrients, unit) => withOwn([foodId, { name: foodId, mapping: null }], nutrients, unit);
const entry = (foodId, quantity, kcal, unit = "g") => ({ foodId, name: foodId ?? "Free text", quantity, unit,
  macros: { kcal, protein: null, carbs: null, fat: null } });
const day = (entries, date = "2026-01-01", completeness = "Vollständig") => ({ day: date, completeness, entries });
const compute = (days, mappings) => {
  const result = computeNutrients(days, new Map(mappings), [iron]);
  return { ...result, iron: result.nutrients[0] };
};

test("a missing reference value stays null, while zero and traces count as known", () => {
  assert.equal(readValue({ value: null, raw: "-" }), null);
  assert.equal(readValue({ value: null }), null);
  assert.equal(readValue(undefined), null);
  assert.deepEqual(readValue({ value: 0 }), { amount: 0, trace: false });
  for (const raw of ["TR", "<LOD", "<LOQ", "<LOD or <LOQ", "< 0,1"])
    assert.deepEqual(readValue({ value: null, raw }), { amount: 0, trace: true }, raw);

  const read = (value) => compute([day([entry("a", 100, 100)])], [mapping("a", [component(100, { FE: value })])]).iron;
  const missing = read({ value: null, raw: "-" });
  assert.deepEqual([missing.total, missing.coveragePercent, missing.completeDays.average, missing.unknownEntries], [null, 0, null, 1]);
  const zero = read({ value: 0 });
  assert.deepEqual([zero.total, zero.coveragePercent, zero.completeDays.average, zero.traceEntries], [0, 100, 0, 0]);
  const trace = read({ value: null, raw: "<LOD" });
  assert.deepEqual([trace.total, trace.coveragePercent, trace.traceEntries], [0, 100, 1]);
});

test("a dish adds all components, and one unknown component makes the total a minimum", () => {
  const known = [component(60, { FE: { value: 2 } }), component(50, { FE: { value: 4 } })];
  const full = compute([day([entry("dish", 200, 300)])], [mapping("dish", known)]).iron;
  assert.equal(full.total, 6.4);
  assert.equal(full.coveragePercent, 100);
  const partial = compute([day([entry("dish", 200, 300)])],
    [mapping("dish", [...known, component(5, { FE: { value: null, raw: "-" } })])]).iron;
  assert.deepEqual([partial.total, partial.coveragePercent, partial.partialEntries], [6.4, 0, 1]);
});

test("averages use complete days, and coverage and estimates are reported by weight", () => {
  const mappings = [mapping("a", [component(100, { FE: { value: 3 } })]),
    mapping("b", [component(100, { FE: { value: 1 } })], { status: "estimated" })];
  const result = compute([
    day([entry("a", 100, 300), entry("b", 100, 100)]),
    day([entry("a", 200, 600), entry(null, null, 200), entry("new", 50, 400)], "2026-01-02"),
    day([entry("a", 1000, 400)], "2026-01-03", "Unvollständig"),
    day([], "2026-01-04"),
  ], mappings);
  assert.equal(result.iron.total, 40);
  assert.deepEqual(result.iron.completeDays, { average: 5, days: 2, coveragePercent: 62.5 });
  assert.equal(result.iron.coveragePercent, 70);
  assert.equal(result.iron.estimatedPercent, 2.5);
  assert.equal(result.estimatedKcalPercent, 5);
  assert.deepEqual([result.trackedDays, result.completeDays], [3, 2]);
  assert.deepEqual(result.iron.topSources.map(({ foodId, amount, percent }) => [foodId, amount, percent]), [["a", 39, 97.5], ["b", 1, 2.5]]);
  assert.deepEqual(result.unmapped.map(({ foodId, reason, kcal }) => [foodId, reason, kcal]),
    [["new", "not_mapped", 400], [null, "no_food", 200]]);
});

test("units must match, and a verified food without components adds a known zero", () => {
  const milk = mapping("milk", [component(103, { FE: { value: 1 } })], { unit: "ml" });
  const result = compute([day([entry("milk", 200, 130, "ml"), entry("milk", 200, 130, "g")])], [milk]);
  assert.equal(result.iron.total, 2.06);
  assert.equal(result.iron.coveragePercent, 50);
  assert.deepEqual(result.unmapped.map((item) => [item.unit, item.reason]), [["g", "unit_mismatch"]]);
  const creatine = compute([day([entry("creatine", 5, 0)])], [mapping("creatine", [])]);
  assert.equal(creatine.iron.total, 0);
  assert.equal(creatine.iron.coveragePercent, null, "coverage by calories is undefined without calories");
  assert.equal(creatine.entries.mapped, 1);
});

test("an own value comes before the components and is not scaled with their grams", () => {
  const dish = mapping("a", [component(50, { FE: { value: 4 } }), component(300, { FE: { value: null, raw: "-" } })], { status: "estimated" });
  const days = [day([entry("a", 200, 400)])];
  const reference = compute(days, [dish]).iron;
  assert.deepEqual([reference.total, reference.coveragePercent, reference.estimatedPercent, reference.partialEntries], [4, 0, 100, 1]);
  const { iron, ...result } = compute(days, [withOwn(dish, [own(7)])]);
  assert.deepEqual([iron.total, iron.coveragePercent, iron.estimatedPercent, iron.partialEntries], [14, 100, 0, 0]);
  assert.deepEqual(iron.topSources, [{ foodId: "a", name: "a", amount: 14, estimated: false, percent: 100 }]);
  assert.equal(result.estimatedKcalPercent, 100, "the components of the food are still estimated");
  const other = compute(days, [withOwn(dish, [own(7, "verified", "MG")])]).iron;
  assert.deepEqual([other.total, other.partialEntries], [4, 1], "other nutrients keep the components");
});

test("an own 0 is a real amount, while null is unknown and hides the components", () => {
  const read = (value) => compute([day([entry("a", 100, 100)])], [withOwn(mapping("a", [component(100, { FE: { value: 3 } })]), [own(value)])]).iron;
  const zero = read(0);
  assert.deepEqual([zero.total, zero.coveragePercent, zero.unknownEntries, zero.traceEntries, zero.completeDays.average], [0, 100, 0, 0, 0]);
  const unknown = read(null);
  assert.deepEqual([unknown.total, unknown.coveragePercent, unknown.unknownEntries, unknown.estimatedPercent, unknown.completeDays.average], [null, 0, 1, null, null]);
});

test("a food without components counts its own values, and the rest lowers the coverage", () => {
  const magnesium = { code: "MG", name: "Magnesium", unit: "mg" };
  const { nutrients: [fe, mg], unmapped, entries, mappedKcalPercent } = computeNutrients([day([entry("drink", 250, 100, "ml"), entry("a", 100, 300)])],
    new Map([ownOnly("drink", [own(2, "estimated")], "ml"), mapping("a", [component(100, { FE: { value: 3 }, MG: { value: 10 } })])]), [iron, magnesium]);
  assert.deepEqual([fe.total, fe.coveragePercent, fe.unknownEntries, fe.estimatedPercent], [8, 100, 0, 62.5]);
  assert.deepEqual([mg.total, mg.coveragePercent, mg.unknownEntries, mg.estimatedPercent], [10, 75, 1, 0]);
  assert.deepEqual(unmapped.map(({ foodId, reason }) => [foodId, reason]), [["drink", "own_values_only"]]);
  assert.deepEqual([entries.mapped, mappedKcalPercent], [1, 75]);
});

test("own values and components are checked separately against the unit of the entry", () => {
  const food = withOwn(mapping("a", [component(100, { FE: { value: 1 } })]), [own(9)], "ml");
  const { iron: result, unmapped } = compute([day([entry("a", 100, 100, "g"), entry("a", 100, 100, "ml"), entry("a", null, 200, "ml")])], [food]);
  assert.deepEqual([result.total, result.coveragePercent], [10, 50]);
  assert.deepEqual(unmapped.map((item) => [item.unit, item.reason, item.entries]), [["ml", "unit_mismatch", 2]]);
  const stale = compute([day([entry("b", 100, 100, "g")])], [ownOnly("b", [own(9)], "ml")]);
  assert.deepEqual([stale.iron.total, stale.unmapped[0].reason], [null, "unit_mismatch"]);
});

test("macro warnings report large differences and skip what cannot be compared", () => {
  const values = (kcal) => ({ ENERCC: { value: kcal }, PROT625: { value: null, raw: "TR" }, CHO: { value: null, raw: "-" }, FAT: { value: 0 } });
  const warn = (kcal, extra) => macroWarnings(mapping("a", [component(100, values(kcal))], extra)[1].mapping);
  assert.deepEqual(warn(110), []);
  assert.deepEqual(warn(350), [{ macro: "kcal", food: 100, components: 350 }]);
  assert.deepEqual(warn(350, { unit: "ml" }), []);
});

test("the BLS preparation keeps trace markers and rejects unknown ones", () => {
  const script = `
import json, sys, types, importlib.util
sys.modules["openpyxl"] = types.SimpleNamespace(load_workbook=None)
spec = importlib.util.spec_from_file_location("prepare", sys.argv[1])
prepare = importlib.util.module_from_spec(spec); spec.loader.exec_module(prepare)
def read(raw):
    try: return prepare.marker(raw)
    except ValueError: return "rejected"
print(json.dumps([read(raw) for raw in [None, "", "-", "TR", " <LOD ", "<LOQ", "<LOD or <LOQ", "< 0,1", "n/a", -1]]))`;
  const output = execFileSync("python3", ["-B", "-c", script, fileURLToPath(new URL("../scripts/prepare-bls.py", import.meta.url))]);
  assert.deepEqual(JSON.parse(output), [null, null, "-", "TR", "<LOD", "<LOQ", "<LOD or <LOQ", "< 0,1", "rejected", "rejected"]);
});
