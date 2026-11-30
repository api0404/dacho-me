import assert from "node:assert/strict";
import test from "node:test";
import { decimalValue } from "../src/shared/decimal.ts";
test("accepts dot and localized decimal separators without truncating input", () => {
  assert.equal(decimalValue("76,25"), 76.25);
  assert.equal(decimalValue("76.25"), 76.25);
  assert.equal(decimalValue(" 100 "), 100);
  for (const value of ["", "1,2,3", "NaN", "1 234", "1e3", "abc", "-1"])
    assert.equal(decimalValue(value), null);
});
