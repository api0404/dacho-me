import assert from "node:assert/strict";
import test from "node:test";
import { categoryIcon, distinctZoneColor } from "../src/features/places/zone-appearance.ts";

test("Places categories choose their matching icon, including Social and custom fallback", () => {
  for (const category of ["Home", "Education", "Work", "Training", "Social", "Shopping", "Leisure", "Travel"])
    assert.equal(categoryIcon(category), category.toLowerCase());
  assert.equal(categoryIcon("Other"), "pin");
  assert.equal(categoryIcon("Custom"), "pin");
  assert.equal(categoryIcon("toString"), "pin");
});

test("Places chooses distinct colors deterministically until the palette is exhausted", () => {
  const used = ["#769BC9", "#C17BA5", "#36a9a0"];
  for (let i = 0; i < 21; i++) {
    const color = distinctZoneColor(used);
    assert.match(color, /^#[0-9a-f]{6}$/);
    assert.ok(!used.map(value => value.toLowerCase()).includes(color));
    assert.equal(distinctZoneColor([...used].reverse()), color);
    used.push(color);
  }
  assert.match(distinctZoneColor(used), /^#[0-9a-f]{6}$/);
  assert.equal(distinctZoneColor([]), distinctZoneColor(["invalid"]));
});
