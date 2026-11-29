import assert from "node:assert/strict";
import test from "node:test";
import { cleanMorphPlan, morphBasis, morphMeasurements, morphReadiness, morphRequiredLandmarks } from "../geometry/morph.js";
import { calculateMeasurements } from "../geometry/measurements.js";
import { imageToAnatomical } from "../geometry/transforms.js";

const state = {
  view: "profile", image: { width: 350, height: 585 },
  transform: { rotationDegrees: 0, flipX: false }, profileFacing: "right",
  profileReferencePlane: "analysis-horizontal",
  landmarks: Object.fromEntries(morphRequiredLandmarks.map((id, i) => [id, { x: 200+i*2, y: 80+i*30 }])),
};
test("morph uses Atlas orientation including rotations and reflection", () => {
  assert.deepEqual(morphBasis(state), [[1, 0], [0, 1]]);
  assert.deepEqual(morphBasis({ ...state, profileFacing: "left" }), [[-1, 0], [0, 1]]);
  const matrix = morphBasis({ ...state, transform: { rotationDegrees: 30, flipX: true } });
  assert.ok(Math.abs(matrix[0][0]+Math.cos(Math.PI/6)) < 1e-10);
  assert.ok(Math.abs(matrix[0][0]*matrix[1][0]+matrix[0][1]*matrix[1][1]) < 1e-10);
});
test("readiness uses canonical Atlas points, calibration and selected plane", () => {
  assert.equal(morphReadiness(state, 4), null);
  assert.match(morphReadiness(state, null), /Calibrate/);
  assert.match(morphReadiness({ ...state, view: "front" }, 4), /side/);
  assert.match(morphReadiness({ ...state, profileReferencePlane: "estimated-fh" }, 4), /Ex and Trg/);
  assert.equal(morphRequiredLandmarks.includes("Tr"), false);
});
test("unchanged geometry produces Atlas's existing measurement results", () => {
  const points = Object.fromEntries(Object.entries(state.landmarks).map(([id, p]) => [id, imageToAnatomical(p, state.image, state.transform, "profile", "right")]));
  assert.deepEqual(morphMeasurements(state, state.landmarks, 4), calculateMeasurements("profile", state.landmarks, points, 4, "analysis horizontal", { referencePlaneId: "analysis-horizontal" }));
});
test("plan loading bounds saved movements and discards unknown fields", () => {
  const plan = cleanMorphPlan({ genio_x: 99, bsso_x: NaN, arbitrary: 7 });
  assert.equal(plan.genio_x, 20);
  assert.equal(plan.bsso_x, 0);
  assert.equal(plan.arbitrary, undefined);
});
