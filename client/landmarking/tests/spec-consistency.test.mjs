import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const spec = JSON.parse(await readFile(new URL("../instructions/faceiq-landmarking-spec.json", import.meta.url), "utf8"));

test("canonical specification contains 36 front and 35 side measurements", () => {
  assert.equal(spec.schema, "dacho-faceiq-landmarking-spec");
  assert.equal(spec.version, 1);
  assert.equal(spec.measurements.front.length, 36);
  assert.equal(spec.measurements.side.length, 35);
  assert.equal(spec.measurements.front.length + spec.measurements.side.length, 71);
});

test("every canonical required landmark exists in its view registry", () => {
  for (const view of ["front", "side"]) {
    const landmarkIds = new Set(spec.landmarks[view].map(item => item.id));
    for (const measurement of spec.measurements[view]) {
      for (const id of measurement.requiredLandmarks) assert.ok(landmarkIds.has(id), `${view}.${measurement.id} references unknown landmark ${id}`);
    }
  }
});
