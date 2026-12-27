import assert from "node:assert/strict";
import test from "node:test";
import { reminderTiming, scaleText } from "../src/features/journal/model.ts";
test("a reminder says when it appears", () => {
  const rule = (trigger, weekdays = []) => reminderTiming({ trigger, weekdays, localTime: "20:00:00" });
  assert.equal(rule("daily"), "Every day at 20:00");
  assert.equal(rule("weekly", [7, 3]), "Wed, Sun at 20:00");
  assert.equal(rule("weekly", [1, 2, 3, 4, 5, 6, 7]), "Every day at 20:00");
  assert.equal(rule("workout"), "After a workout");
});
test("a rating shows its scale and what the ends mean", () => {
  const metric = { minimum: 1, maximum: 5, unit: "rating", lowAnchor: "Very low", highAnchor: "Very high" };
  assert.equal(scaleText(metric), "1–5 · Very low to very high");
  assert.equal(scaleText({ ...metric, unit: "h", lowAnchor: "", highAnchor: "" }), "1–5 h");
});
