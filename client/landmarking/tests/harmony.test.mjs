import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { faceIqSpec } from "../landmarks/faceiq-spec.generated.js";
import { buildHarmonyPlot, formatIdealRanges, harmonyScoreAt, harmonyScoreBand, isWithinIdealRanges, validateHarmonyProfile } from "../geometry/harmony.js";

const profilePath = fileURLToPath(new URL("../data/harmony/faceiq-white-male-v1.json", import.meta.url));
const profile = JSON.parse(await readFile(profilePath, "utf8"));

test("the white male reference profile covers every canonical harmony measurement", () => {
  assert.equal(validateHarmonyProfile(profile), true);
  for (const view of ["front", "side"]) {
    const expected = faceIqSpec.measurements[view].filter(measurement => measurement.type === "harmony").map(measurement => measurement.id).sort();
    assert.deepEqual(Object.keys(profile.measurements[view]).sort(), expected);
    assert.equal(expected.length, 33);
  }
});

test("ideal range matching supports multiple disjoint ranges", () => {
  const ranges = [{ min: 1, max: 2 }, { min: 4, max: 5 }];
  assert.equal(isWithinIdealRanges(1, ranges), true);
  assert.equal(isWithinIdealRanges(4.5, ranges), true);
  assert.equal(isWithinIdealRanges(3, ranges), false);
  assert.equal(formatIdealRanges(ranges, "ratio"), "1.000×–2.000× or 4.000×–5.000×");
});

test("normalized scores map to restrained status bands at the requested thresholds", () => {
  assert.equal(harmonyScoreBand(10), "excellent");
  assert.equal(harmonyScoreBand(9.5), "excellent");
  assert.equal(harmonyScoreBand(9.49), "good");
  assert.equal(harmonyScoreBand(8), "good");
  assert.equal(harmonyScoreBand(7.99), "fair");
  assert.equal(harmonyScoreBand(6), "fair");
  assert.equal(harmonyScoreBand(5.99), "low");
});

test("curve plotting preserves cubic control points and reference bands", () => {
  const entry = profile.measurements.front.faceWidthToHeightRatio;
  const plot = buildHarmonyPlot(entry, entry.scoringCurve);
  assert.match(plot.path, /^M .+ C .+/);
  assert.equal(plot.bands.length, entry.idealRanges.length);
  assert.ok(plot.bands.every(band => band.width > 0));
  for (const curve of [entry.displayCurve, entry.scoringCurve]) {
    for (const point of curve.points) assert.ok(Math.abs(harmonyScoreAt(curve, point.x) - point.y) < 1e-6);
  }
  assert.equal(harmonyScoreAt(entry.displayCurve, 1.98), 10);
  assert.equal(harmonyScoreAt(entry.scoringCurve, 1.98), 30);
  assert.ok(Math.abs(harmonyScoreAt(entry.scoringCurve, 1.9) - 23.519762372393885) < 1e-9);
  assert.equal(harmonyScoreAt(entry.scoringCurve, -100), entry.scoringCurve.points[0].y);
});

test("sampled harmony plots follow the evaluator across the visible domain", () => {
  const entry = profile.measurements.front.cheekboneHeight;
  const plot = buildHarmonyPlot(entry, entry.displayCurve, { sampleCount: 180 });
  assert.match(plot.path, /^M .+ L .+/);
  assert.match(plot.areaPath, / Z$/);
  assert.equal((plot.path.match(/\bL\b/g) || []).length, 180);
  assert.equal(plot.yMin, 0);
  assert.equal(plot.yMax, 10);
});

test("every completed ratio can produce a finite signed weighted score", () => {
  for (const measurements of Object.values(profile.measurements)) for (const entry of Object.values(measurements)) {
    for (const value of [entry.domain.min, (entry.domain.min + entry.domain.max) / 2, entry.domain.max]) {
      assert.ok(Number.isFinite(harmonyScoreAt(entry.scoringCurve, value)));
    }
  }
});
