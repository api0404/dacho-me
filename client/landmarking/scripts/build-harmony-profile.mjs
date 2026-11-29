import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { faceIqSpec } from "../landmarks/faceiq-spec.generated.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = JSON.parse(await readFile(path.join(root, "instructions/faceiq-white-male-harmony-curves.json"), "utf8"));
const outputDir = path.join(root, "data/harmony");
const normalize = value => String(value).toLowerCase()
  .replace(/\bsetedness\b/g, "setness").replace(/\bw\b/g, "width").replace(/\bh\b/g, "height")
  .replace(/\((?:fwh?r|esr|jfa|iaa)\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const aliases = new Map([
  [normalize("Mouth width to nose width ratio"), "mouthToNoseWidthRatio"],
  [normalize("Deviation of IAA(Ipsilateral alar angle) & JFA(Jaw frontal angle)"), "midfaceJawAngleDifference"],
  [normalize("Recession relative to frankfort plane"), "chinPositionRelativeToFrankfort"],
  [normalize("Nasal W to H ratio"), "nasalWidthToHeightRatio"],
]);
const unitMap = { x: "ratio", "%": "percent", "°": "deg", mm: "mm" };
const measurements = { front: {}, side: {} };
const normalizeCurve = config => {
  const points = (config?.customPoints || []).map(point => ({
    x: point.x, y: point.y,
    left: [point.leftHandleX, point.leftHandleY], right: [point.rightHandleX, point.rightHandleY],
  }));
  if (points.length < 2) throw new Error("A reference curve must have at least two control points");
  const verticalValues = points.flatMap(point => [point.y, point.left[1], point.right[1]]);
  return {
    type: "piecewise-cubic-bezier",
    minScore: Math.min(...verticalValues),
    maxScore: Math.max(...verticalValues),
    nominalMaxScore: Number(config.maxScore),
    points,
  };
};

for (const curve of source.scoredRatios) {
  const definitions = faceIqSpec.measurements[curve.view].filter(item => item.type === "harmony");
  const wanted = normalize(curve.name);
  const definition = definitions.find(item => item.id === aliases.get(wanted)) || definitions.find(item => normalize(item.name) === wanted);
  if (!definition) throw new Error(`No canonical measurement matches curve: ${curve.view} / ${curve.name}`);
  if (unitMap[curve.unit] && unitMap[curve.unit] !== definition.unit) throw new Error(`Unit mismatch for ${definition.id}: ${curve.unit} / ${definition.unit}`);
  measurements[curve.view][definition.id] = {
    idealRanges: [{ min: curve.idealMin, max: curve.idealMax, label: "Ideal" }],
    domain: { min: curve.rangeMin, max: curve.rangeMax },
    displayCurve: normalizeCurve(curve.displayCurveConfig),
    scoringCurve: normalizeCurve(curve.scoringCurveConfig),
  };
}

for (const view of ["front", "side"]) {
  const expected = faceIqSpec.measurements[view].filter(item => item.type === "harmony").length;
  if (Object.keys(measurements[view]).length !== expected) throw new Error(`${view} profile has ${Object.keys(measurements[view]).length} curves; expected ${expected}`);
}

const profile = {
  schema: "dacho-harmony-reference-profile", version: 1, id: "faceiq-white-male-v1",
  label: "White/Caucasian male · FaceIQ",
  population: {
    sex: "male", ancestry: "white-caucasian",
    display: "White/Caucasian male",
    note: "A demographic-specific aesthetic reference extracted from FaceIQ Labs analysis data; it is not a medical or universal standard.",
  },
  curveSemantics: {
    interpolation: "piecewise cubic Bezier; numerically invert monotonic x to solve parameter t",
    outOfDomain: "nearest endpoint score",
    displayCurve: "standardized visual score",
    scoringCurve: "signed weighted score contribution",
  },
  source: { artifact: source.source, note: source.demographic.note },
  measurements,
};

await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, `${profile.id}.json`), `${JSON.stringify(profile, null, 2)}\n`);
console.log(`Built ${profile.id}: ${Object.keys(measurements.front).length} front + ${Object.keys(measurements.side).length} side curves`);
