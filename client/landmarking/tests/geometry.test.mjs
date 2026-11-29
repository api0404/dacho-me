import test from "node:test";
import assert from "node:assert/strict";
import { angle, distance, distancePointToLine, lineIntersection, lineThrough, midpoint, projectPointOntoLine, signedPerpendicularDistance } from "../geometry/geometry.js";
import { imageToNormalized, normalizedToImage, imageToViewport, viewportToImage } from "../geometry/coordinates.js";
import { anatomicalToImage, imageToAnatomical, rotationToHorizontal, rotationToVertical } from "../geometry/transforms.js";
import { calculateMeasurements } from "../geometry/measurements.js";
import { calculateFrankfortEstimate, DEFAULT_FRANKFORT_OFFSET_DEGREES, rotateAnatomicalPointsToEstimatedFH } from "../geometry/frankfort.js";
import { nPerpendicularLineInImage } from "../geometry/reference-planes.js";

test("distance, midpoint, and angle retain floating-point precision", () => {
  assert.equal(distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.deepEqual(midpoint({ x: .1, y: .3 }, { x: .3, y: .7 }), { x: .2, y: .5 });
  assert.ok(Math.abs(angle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }) - 90) < 1e-12);
});

test("image and normalized coordinates round-trip", () => {
  const image = { width: 3024, height: 4032 }; const point = { x: 1672.42, y: 2549.77 };
  const rebuilt = normalizedToImage(imageToNormalized(point, image), image);
  assert.ok(Math.abs(rebuilt.x - point.x) < 1e-10); assert.ok(Math.abs(rebuilt.y - point.y) < 1e-10);
});

test("image and viewport coordinates round-trip under zoom and pan", () => {
  const view = { scale: 3.75, offsetX: -912.2, offsetY: 83.4 }; const point = { x: 531.25, y: 744.125 };
  const rebuilt = viewportToImage(imageToViewport(point, view), view);
  assert.ok(Math.abs(rebuilt.x - point.x) < 1e-10); assert.ok(Math.abs(rebuilt.y - point.y) < 1e-10);
});

test("profile facing left flips only anatomical x", () => {
  const image = { width: 100, height: 100 }; const point = { x: 80, y: 30 };
  assert.deepEqual(imageToAnatomical(point, image, {}, "profile", "right"), { x: 30, y: 20 });
  assert.deepEqual(imageToAnatomical(point, image, {}, "profile", "left"), { x: -30, y: 20 });
});

test("anatomical and image coordinates round-trip for both profile directions", () => {
  const image = { width: 900, height: 1200 }; const transform = { rotationDegrees: 8.4, flipX: true }; const point = { x: 623.25, y: 481.75 };
  for (const facing of ["left", "right"]) {
    const rebuilt = anatomicalToImage(imageToAnatomical(point, image, transform, "profile", facing), image, transform, "profile", facing);
    assert.ok(Math.abs(rebuilt.x - point.x) < 1e-9); assert.ok(Math.abs(rebuilt.y - point.y) < 1e-9);
  }
});

test("Ex–Trg estimate subtracts the centralized population offset", () => {
  const radians = 17.1 * Math.PI / 180;
  const estimate = calculateFrankfortEstimate({ Trg: { x: 0, y: 0 }, Ex: { x: Math.cos(radians), y: Math.sin(radians) } });
  assert.equal(DEFAULT_FRANKFORT_OFFSET_DEGREES, 17.6);
  assert.ok(Math.abs(estimate.exTrgAngleDeg - 17.1) < 1e-10);
  assert.ok(Math.abs(estimate.estimatedFHAngleDeg + .5) < 1e-10);
});

test("Ex–Trg estimate is invariant to raw profile direction", () => {
  const image = { width: 100, height: 100 };
  const right = { Trg: imageToAnatomical({ x: 20, y: 60 }, image, {}, "profile", "right"), Ex: imageToAnatomical({ x: 80, y: 42 }, image, {}, "profile", "right") };
  const left = { Trg: imageToAnatomical({ x: 80, y: 60 }, image, {}, "profile", "left"), Ex: imageToAnatomical({ x: 20, y: 42 }, image, {}, "profile", "left") };
  assert.ok(Math.abs(calculateFrankfortEstimate(right).exTrgAngleDeg - calculateFrankfortEstimate(left).exTrgAngleDeg) < 1e-12);
});

test("estimated FH reference rotation makes the estimate horizontal", () => {
  const points = { Trg: { x: 0, y: 0 }, Ex: { x: 10, y: 3 }, N: { x: 2, y: 8 } };
  const estimate = calculateFrankfortEstimate(points, { offsetDegrees: 0 });
  const rotated = rotateAnatomicalPointsToEstimatedFH(points, estimate.estimatedFHAngleDeg);
  assert.ok(Math.abs(rotated.Ex.y - rotated.Trg.y) < 1e-12);
});

test("reference alignment rotations produce horizontal and vertical axes", () => {
  assert.ok(Math.abs(rotationToHorizontal({ x: 0, y: 0 }, { x: 10, y: 10 }) + 45) < 1e-12);
  assert.ok(Math.abs(rotationToVertical({ x: 0, y: 0 }, { x: 10, y: 10 }) - 45) < 1e-12);
});

test("line projection and signed distance are consistent", () => {
  const line = lineThrough({ x: 0, y: 0 }, { x: 10, y: 0 });
  assert.equal(distancePointToLine({ x: 4, y: 3 }, line), 3);
  assert.deepEqual(projectPointOntoLine({ x: 4, y: 3 }, line), { x: 4, y: 0 });
});

test("millimetre measurements require and use explicit calibration", () => {
  const points = { NoseBottom: { x: 0, y: -10 }, NasalBase: { x: 0, y: 0 } };
  assert.equal(calculateMeasurements("front", points, points).noseTipPosition.status, "invalid");
  assert.equal(calculateMeasurements("front", points, points, 2).noseTipPosition.value, -5);
});

test("N′-perp chin signs are + anterior and − posterior for both profile directions", () => {
  const image = { width: 100, height: 100 };
  for (const [facing, raw] of Object.entries({
    right: { N: { x: 40, y: 30 }, Pg: { x: 60, y: 70 } },
    left: { N: { x: 60, y: 30 }, Pg: { x: 40, y: 70 } },
  })) {
    const points = Object.fromEntries(Object.entries(raw).map(([id, point]) => [id, imageToAnatomical(point, image, {}, "profile", facing)]));
    const measurements = calculateMeasurements("profile", raw, points, 2);
    assert.equal(measurements.chinPositionRelativeToFrankfort.value, 10);
    assert.equal(measurements.chinPositionRelativeToFrankfort.signConvention, "positive = anterior; negative = posterior");
  }
});

test("line intersection returns the FaceIQ jaw construction point", () => {
  const ramus = lineThrough({ x: 0, y: 10 }, { x: 5, y: 0 });
  const mandible = lineThrough({ x: 10, y: -5 }, { x: 5, y: 0 });
  const intersection = lineIntersection(ramus, mandible);
  assert.ok(Math.abs(intersection.x - 5) < 1e-12);
  assert.ok(Math.abs(intersection.y) < 1e-12);
});

test("FaceIQ E-line sign is positive behind and negative in front", () => {
  const base = { Prn: { x: 0, y: 10 }, Pg: { x: 0, y: -10 } };
  const anterior = calculateMeasurements("profile", { ...base, UL: { x: 6, y: 0 } }, { ...base, UL: { x: 6, y: 0 } }, 2).upperLipELine;
  const posterior = calculateMeasurements("profile", { ...base, UL: { x: -6, y: 0 } }, { ...base, UL: { x: -6, y: 0 } }, 2).upperLipELine;
  assert.equal(anterior.value, -3);
  assert.equal(posterior.value, 3);
});

test("missing landmarks produce incomplete measurements, never zero", () => {
  const result = calculateMeasurements("front", {}, {}, 2).faceWidthToHeightRatio;
  assert.equal(result.status, "incomplete");
  assert.equal(result.value, null);
  assert.ok(result.missingLandmarks.includes("ZyL"));
});

test("representative front ratio follows the canonical FWHR construction", () => {
  const points = { ZyL: { x: -50, y: 0 }, ZyR: { x: 50, y: 0 }, CupidPeakL: { x: -4, y: -40 }, CupidPeakR: { x: 4, y: -20 }, BrowInnerL: { x: -10, y: 20 }, BrowInnerR: { x: 10, y: 20 } };
  assert.equal(calculateMeasurements("front", points, points, 2).faceWidthToHeightRatio.value, 2);
});

test("upper-lip measurements use the midpoint of both Cupid peaks, never CupidDip", () => {
  const points = {
    ZyL: { x: -50, y: 0 }, ZyR: { x: 50, y: 0 }, PuL: { x: -20, y: 10 }, PuR: { x: 20, y: 10 },
    CupidPeakL: { x: -4, y: -40 }, CupidPeakR: { x: 4, y: -20 }, CupidDip: { x: 0, y: 500 },
    BrowInnerL: { x: -10, y: 20 }, BrowInnerR: { x: 10, y: 20 }, Li: { x: 0, y: -50 }, Sto: { x: 0, y: -40 },
    NasalBase: { x: 0, y: 0 }, Me: { x: 0, y: -100 }, Sn: { x: 0, y: -10 },
  };
  const measurements = calculateMeasurements("front", points, points, 2);
  assert.equal(measurements.faceWidthToHeightRatio.value, 2);
  assert.equal(measurements.midfaceRatio.value, 1);
  assert.equal(measurements.cheekboneHeight.value, 75);
  assert.equal(measurements.lipThickness.value, 20);
  assert.equal(measurements.lowerLipToUpperLipRatio.value, 1);
  assert.equal(measurements.chinToPhiltrumRatio.value, 2.5);
  assert.ok(measurements.faceWidthToHeightRatio.requiredLandmarks.includes("CupidPeakL"));
  assert.ok(measurements.faceWidthToHeightRatio.requiredLandmarks.includes("CupidPeakR"));
  assert.ok(!measurements.faceWidthToHeightRatio.requiredLandmarks.includes("CupidDip"));
});

test("complex measurement constructions distinguish measured and reference geometry", () => {
  const thirds = { Tr: { x: 0, y: 90 }, Me: { x: 0, y: -90 }, BrowInnerL: { x: -12, y: 35 }, BrowInnerR: { x: 12, y: 35 } };
  const topThird = calculateMeasurements("front", thirds, thirds, 2).topThird.construction;
  assert.deepEqual(topThird.lines.map(line => [line.kind, line.role]), [["dimension", "primary"], ["dimension", "secondary"]]);
  assert.ok(topThird.lines.every(line => [line.start.x, line.start.y, line.end.x, line.end.y].every(Number.isFinite)));

  const eyes = {
    EnL: { x: -25, y: 10 }, ExL: { x: -45, y: 12 }, UpperLidL: { x: -35, y: 14 }, LowerLidL: { x: -35, y: 6 },
    EnR: { x: 25, y: 10 }, ExR: { x: 45, y: 12 }, UpperLidR: { x: 35, y: 14 }, LowerLidR: { x: 35, y: 6 },
  };
  const aspect = calculateMeasurements("front", eyes, eyes, 2).eyeAspectRatio.construction;
  assert.deepEqual(aspect.lines.map(line => line.role), ["primary", "secondary", "primary", "secondary"]);
  const tilt = calculateMeasurements("front", eyes, eyes, 2).lateralCanthalTilt.construction;
  assert.equal(tilt.angles.length, 2);
  assert.equal(tilt.lines.filter(line => line.role === "reference").length, 2);
});

test("profile constructions explicitly model angle arcs and perpendicular offsets", () => {
  const jaw = { EarNotch: { x: 0, y: 10 }, UpperGonion: { x: 5, y: 0 }, ChinBottom: { x: 10, y: -5 }, LowerGonion: { x: 5, y: 0 } };
  const gonial = calculateMeasurements("profile", jaw, jaw, 2).gonialAngle.construction;
  assert.equal(gonial.angles.length, 1);
  assert.equal(gonial.lines.length, 2);

  const lips = { Prn: { x: 0, y: 10 }, Pg: { x: 0, y: -10 }, UL: { x: 6, y: 0 } };
  const eLine = calculateMeasurements("profile", lips, lips, 2).upperLipELine.construction;
  assert.equal(eLine.lines.find(line => line.role === "reference")?.label, "reference line");
  assert.equal(eLine.lines.find(line => line.kind === "dimension")?.label, "signed distance");
});

test("N′-perp overlay is perpendicular to the selected estimated FH", () => {
  const state = { view: "profile", profileFacing: "right", image: { width: 100, height: 100 }, transform: {}, profileReferencePlane: "estimated-fh", frankfortEstimate: { offsetDegrees: 0 } };
  const points = { N: { x: 0, y: 0 }, Trg: { x: -20, y: 0 }, Ex: { x: 20, y: 20 } };
  const line = nPerpendicularLineInImage(state, points, 10);
  const imagePoints = { start: imageToAnatomical(line.start, state.image, {}, "profile", "right"), end: imageToAnatomical(line.end, state.image, {}, "profile", "right") };
  const estimate = calculateFrankfortEstimate(points, state.frankfortEstimate);
  const aligned = rotateAnatomicalPointsToEstimatedFH(imagePoints, estimate.estimatedFHAngleDeg);
  assert.ok(Math.abs(aligned.start.x - aligned.end.x) < 1e-10);
});
