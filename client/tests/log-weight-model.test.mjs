import assert from "node:assert/strict";
import { test } from "node:test";
import { latestWeight, unusualWeight, weightChange } from "../src/features/weight/log-weight.ts";

const entry = (kg, stamp) => ({ id: stamp, day: stamp.slice(0, 10), stamp, kg });
test("the newest entry is compared", () => {
  assert.equal(latestWeight([]), undefined);
  const entries = [entry(78, "2026-12-28T06:00:00.000Z"), entry(77, "2026-12-29T06:00:00.000Z"), entry(79, "2026-12-29"), entry(80, "2026-12-01")];
  assert.equal(latestWeight(entries).kg, 77);
  assert.match(weightChange(77.45, entries[1]), /^\+0\.45 kg since /);
  assert.match(weightChange(76.5, entries[1]), /^−0\.5 kg since /);
  assert.match(weightChange(77, entries[1]), /^No change since /);
});
test("a weight far from the last one needs a confirmation", () => {
  const last = entry(77.6, "2026-12-28");
  assert.equal(unusualWeight(80.6, last), undefined, "exactly 3 kg");
  assert.equal(unusualWeight(74.6, last), undefined);
  assert.match(unusualWeight(80.61, last), /77\.6 kg/);
  assert.match(unusualWeight(7.76, last), /77\.6 kg/);
  assert.equal(unusualWeight(80), undefined, "nothing to compare with");
  assert.ok(unusualWeight(8) && unusualWeight(776));
});
