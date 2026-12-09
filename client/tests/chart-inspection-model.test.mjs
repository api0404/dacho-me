import assert from "node:assert/strict";
import test from "node:test";
import { nearestChartPoint, chartKeyIndex } from "../src/shared/chart-inspection.ts";

test("chart inspection snaps to a real x coordinate and disambiguates shared timestamps", () => {
  const points = [{ x: 0, y: 1 }, { x: 10, y: 2 }, { x: 10, y: 8 }, { x: 30, y: 5 }];
  assert.equal(nearestChartPoint(points, 12, 9), 2);
  assert.equal(nearestChartPoint(points, 28, 0), 3);
  assert.equal(nearestChartPoint([], 2, 4), null);
  assert.equal(nearestChartPoint([{ x: 3 }, { x: 7 }], 6, 9), 1);
});
test("chart keyboard navigation stays within available points", () => {
  assert.equal(chartKeyIndex("ArrowRight", null, 3), 0);
  assert.equal(chartKeyIndex("ArrowLeft", null, 3), 2);
  assert.equal(chartKeyIndex("ArrowRight", 2, 3), 2);
  assert.equal(chartKeyIndex("Home", 2, 3), 0);
  assert.equal(chartKeyIndex("Escape", 2, 3), null);
  assert.equal(chartKeyIndex("End", null, 0), null);
});
