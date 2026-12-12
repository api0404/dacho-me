import test from "node:test";
import assert from "node:assert/strict";
import { associateProgram, assignPrescriptions } from "../dist/src/domains/training/program-association.js";

const workout = (day, name, ids) => ({
  id: String(day), week: 0, day, name,
  exercises: ids.map(id => ({ id, key: "", name: id, muscles: [], note: "", alternatives: [], sets: [] })),
});
const version = {
  major: 1, minor: 0, program_id: "p", enrollment_id: "e", observed_at: new Date("2026-01-03T08:00:00Z"),
  snapshot: { title: "Test", workouts: [workout(0, "Upper", ["shared", "press"]), workout(1, "Lower", ["shared", "squat"])] },
};
const record = { program: "Test", title: "", day: "2026-01-01", startedAt: null, completedAt: null };

test("stable exercise IDs can identify a shortened workout, but shared IDs do not break a tie", () => {
  const resolved = associateProgram(record, ["squat"], [version]);
  assert.equal(resolved.association.split, "Lower");
  assert.equal(resolved.association.identity, "exercise");
  assert.equal(associateProgram(record, ["shared"], [version]).association.split, null);
  assert.equal(associateProgram(record, ["shared"], [version]).slots.length, 0);
});

test("date-only rows at a version boundary and unrelated program IDs stay unknown", () => {
  assert.equal(associateProgram({ ...record, day: "2026-01-03" }, ["squat"], [version]).association.provenance, "unknown");
  const unrelated = { ...record, programContext: { programId: "other", enrollmentId: null, week: 0, day: 1 } };
  assert.equal(associateProgram(unrelated, ["squat"], [version]).association.version, null);
});

test("duplicate exercise IDs do not assign an arbitrary prescription", () => {
  const slots = [{ id: "one", providerExerciseId: "press" }, { id: "two", providerExerciseId: "press" }];
  const mapping = assignPrescriptions(slots, ["press"]);
  assert.deepEqual(mapping.assignments, [null]);
  assert.deepEqual([...mapping.ambiguous], ["one", "two"]);
});
