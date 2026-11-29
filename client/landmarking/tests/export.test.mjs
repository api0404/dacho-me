import test from "node:test";
import assert from "node:assert/strict";
import { buildExportData } from "../export/project.js";

test("export includes original, normalized, and anatomical coordinates", () => {
  const state = {
    view: "profile", profileFacing: "left", image: { width: 1000, height: 2000, filename: "face.jpg" },
    transform: { rotationDegrees: 0, flipX: false }, calibration: { type: "none" }, landmarks: { N: { x: 750.25, y: 500.5 } },
  };
  const exported = buildExportData(state, {});
  assert.equal(exported.schema, "dacho-landmarking");
  assert.equal(exported.landmarks.N.xNormalized, 0.75025);
  assert.equal(exported.landmarks.N.yNormalized, 0.25025);
  assert.equal(exported.landmarks.N.anatomical.x, -250.25);
  assert.equal(exported.landmarks.N.anatomical.y, 499.5);
});

test("profile export identifies the Ex–Trg estimate and custom offset", () => {
  const state = {
    view: "profile", profileFacing: "right", image: { width: 100, height: 100, filename: "profile.png" },
    transform: { rotationDegrees: 0, flipX: false }, calibration: { type: "none" }, profileReferencePlane: "estimated-fh",
    frankfortEstimate: { method: "exocanthion-tragion", offsetDegrees: 17.6, source: "custom", note: "Validated source" },
    landmarks: { Trg: { x: 20, y: 50 }, Ex: { x: 80, y: 31.536 } },
  };
  const exported = buildExportData(state, {});
  assert.equal(exported.frankfortEstimate.method, "exocanthion-tragion");
  assert.equal(exported.frankfortEstimate.offsetDeg, 17.6);
  assert.equal(exported.frankfortEstimate.offsetSource, "custom");
  assert.equal(exported.frankfortEstimate.note, "Validated source");
  assert.equal(exported.measurementReferencePlane, "estimated-fh");
  assert.equal(typeof exported.frankfortEstimate.exTrgAngleDeg, "number");
  assert.equal(typeof exported.frankfortEstimate.estimatedFHAngleDeg, "number");
});
