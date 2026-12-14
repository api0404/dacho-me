import assert from "node:assert/strict";
import test from "node:test";
import { durationLabel, exerciseHistory, latestSetImprovements, programSlotSeries, programTargetLabel } from "../src/features/training/model.ts";

const set = (order, load, reps) => ({ id: String(order), order, load, reps, rir: null, note: "" });
const exercise = (series, mode, ...sets) => ({ series, name: series, mode, perSide: false, target: null, sets });
const workout = (day, ...exercises) => ({ id: day, day, exercises });
const compare = (...sessions) => latestSetImprovements(sessions, exerciseHistory(sessions));

test("finds the most improved set in the latest workout using the last performance of each exercise", () => {
  const latest = workout("29", exercise("Pull-up", "bodyweight", set(1, null, 8), set(3, null, 6)),
    exercise("Chest press", "equipment", set(1, 15, 12), set(2, 15, 11)));
  const unrelated = workout("27", exercise("Squat", "barbell", set(1, 140, 8)));
  const lastPerformance = workout("22", exercise("Pull-up", "bodyweight", set(1, null, 6), set(3, null, 4)),
    exercise("Chest press", "equipment", set(1, 12.5, 13), set(2, 12.5, 10)));
  const older = workout("20", exercise("Chest press", "equipment", set(2, 5, 5)));

  const { improvements, compared } = compare(latest, unrelated, lastPerformance, older);
  const [best] = improvements;
  assert.deepEqual(improvements.map(item => [item.exercise.series, item.order]),
    [["Pull-up", 3], ["Pull-up", 1], ["Chest press", 2], ["Chest press", 1]]);
  assert.equal(compared, true);
  assert.equal(best.exercise.series, "Pull-up");
  assert.equal(best.order, 3);
  assert.equal(best.previousSession, lastPerformance);
  assert.equal(best.change, 0.5);
  assert.equal(best.metric, "reps");
});

test("ranks loaded sets by load times reps and compares matching set numbers", () => {
  const { improvements: [best] } = compare(
    workout("29", exercise("Incline bench", "barbell", set(1, 45, 8), set(2, 40, 9))),
    workout("22", exercise("Incline bench", "barbell", set(2, 40, 8), set(1, 40, 10))),
  );
  assert.equal(best.order, 2);
  assert.equal(best.change, 0.125);
  assert.equal(best.metric, "load × reps");
});

test("handles lower assistance for equal reps and skips incomparable entries", () => {
  const { improvements: [best] } = compare(
    workout("29", exercise("Assisted", "assisted", set(1, 15, 8), set(2, 10, 15)),
      exercise("Press", "equipment", set(1, 100, 20), set(1, 200, 20), set(2, 20, 9), set(null, 100, 20))),
    workout("22", exercise("Assisted", "assisted", set(1, 20, 8), set(2, 30, 7)),
      exercise("Press", "equipment", set(1, 10, 8), set(2, 0, 0), set(null, 10, 8))),
  );
  assert.equal(best.exercise.series, "Assisted");
  assert.equal(best.order, 1);
  assert.equal(best.change, 0.25);
  assert.equal(best.metric, "less assistance");
});

test("does not reach further back when the previous workout lacks that set", () => {
  const latest = workout("29", exercise("Press", "equipment", set(2, 50, 10)));
  const previous = workout("22", exercise("Press", "equipment", set(1, 20, 8)));
  const older = workout("17", exercise("Press", "equipment", set(2, 20, 8)));

  assert.deepEqual(compare(latest, previous, older), { improvements: [], compared: false });
  assert.deepEqual(compare(latest, workout("22", exercise("Press", "equipment", set(2, 50, 10)))),
    { improvements: [], compared: true });
});

test("formats recorded workout duration and keeps missing durations unknown", () => {
  assert.equal(durationLabel(5633), "1h 33m 53s");
  assert.equal(durationLabel(3600), "1h");
  assert.equal(durationLabel(60), "1m");
  assert.equal(durationLabel(8), "8s");
  for (const value of [undefined, null, 0, -1, Infinity, NaN])
    assert.equal(durationLabel(value), "—");
});

test("strength summary uses matched-effort estimates and avoids volume comparisons", () => {
  const a = { ...set(1, 100, 8), rir: 1 };
  const b = { ...set(1, 90, 8), rir: 1 };
  const latest = workout("29", exercise("Squat", "barbell", a), exercise("Press", "equipment", set(1, 25, 12)));
  const prior = workout("22", exercise("Squat", "barbell", b), exercise("Press", "equipment", set(1, 20, 10)));
  const sessions = [latest, prior];
  const result = latestSetImprovements(sessions, exerciseHistory(sessions), "strength");
  assert.equal(result.improvements.length, 1);
  assert.equal(result.improvements[0].metric, "est. 1RM");
  assert.ok(Math.abs(result.improvements[0].change - 1/9) < 1e-10);
  b.rir = 3;
  assert.equal(latestSetImprovements(sessions, exerciseHistory(sessions), "strength").improvements.length, 0);
});

test("plan links resolve only an unambiguous series and retain varied targets", () => {
  const slot = { id: "slot", name: "Squat", alias: "", providerExerciseId: "squat", prescriptions: [
    { target: 8, targetMin: null, targetMax: null, targetType: "reps", targetUnit: "reps", intensity: [2], intensityUnit: "RIR" },
    { target: 6, targetMin: null, targetMax: null, targetType: "reps", targetUnit: "reps", intensity: [1], intensityUnit: "RIR" }
  ] };
  const a = { ...exercise("one", "barbell"), mediaExerciseId: JSON.stringify(["squat", "barbell", false]) };
  const b = { ...a, series: "two" };
  assert.equal(programSlotSeries(slot, [workout("1", a)]), "one");
  assert.equal(programSlotSeries(slot, [workout("1", a, b)]), undefined);
  assert.equal(programTargetLabel(slot), "1 × 8 · 2 RIR; 1 × 6 · 1 RIR");
});

test("repetition target type overrides misleading time unit and converts RPE to RIR", () => {
  const prescription = { target: 0, targetMin: 5, targetMax: 8,
    targetType: "reps_range", targetUnit: "minutes", intensity: [8, 9], intensityUnit: "RPE_range" };
  assert.equal(programTargetLabel({ prescriptions: Array(3).fill(prescription) }), "3 × 5–8 · 1–2 RIR");
  assert.equal(programTargetLabel({ prescriptions: [{ ...prescription, targetType: "duration", targetUnit: "minutes" }] }), "1 × 5–8 minutes · 1–2 RIR");
  assert.equal(programTargetLabel({ prescriptions: [{ ...prescription, intensity: [9], intensityUnit: "RPE" }] }), "1 × 5–8 · 1 RIR");
  assert.equal(programTargetLabel({ prescriptions: [{ ...prescription, intensity: [0], intensityUnit: "RIR" }] }), "1 × 5–8 · 0 RIR");
});
