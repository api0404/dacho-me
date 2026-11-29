import { imageToAnatomical } from "./transforms.js";
import { orientPointsToProfileReference, profileReferenceAngleDegrees } from "./reference-planes.js";
import { calculateMeasurements } from "./measurements.js";

export const morphRequiredLandmarks = ["G", "N", "Prn", "Cm", "Sn", "UL", "LL", "Sl", "Pg", "Me", "CervicalPoint", "NeckPoint"];
export const morphMovements = [
  { key: "lf1_x", label: "Maxilla advancement", unit: "mm", min: -20, max: 20 },
  { key: "bsso_x", label: "Mandible advancement", unit: "mm", min: -20, max: 20 },
  { key: "genio_x", label: "Chin advancement", unit: "mm", min: -20, max: 20 },
  { key: "lf1_y", label: "Maxilla vertical · + down", unit: "mm", min: -20, max: 20 },
  { key: "genio_y", label: "Chin vertical · + down", unit: "mm", min: -20, max: 20 },
  { key: "mandibular_rotation_deg", label: "Mandible rotation · + clockwise in right-facing view", unit: "°", min: -10, max: 10 },
];
export const zeroMorphPlan = () => Object.fromEntries(morphMovements.map(({ key }) => [key, 0]));
export function cleanMorphPlan(plan = {}) {
  return Object.fromEntries(morphMovements.map(({ key, min, max }) => {
    const value = Number(plan[key] ?? 0);
    return [key, Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : 0];
  }));
}

function anatomical(state, landmarks) {
  return Object.fromEntries(Object.entries(landmarks).map(([id, point]) => [id,
    imageToAnatomical(point, state.image, state.transform, "profile", state.profileFacing),
  ]));
}

export function morphReferenceAngle(state) {
  return profileReferenceAngleDegrees(state, anatomical(state, state.landmarks));
}

export function morphBasis(state) {
  const angle = morphReferenceAngle(state);
  const basisPoints = orientPointsToProfileReference(anatomical(state, {
    origin: { x: 0, y: 0 }, x: { x: 1, y: 0 }, y: { x: 0, y: 1 },
  }), angle);
  const { origin, x, y } = basisPoints;
  return [[x.x-origin.x, y.x-origin.x], [origin.y-x.y, origin.y-y.y]];
}

export function morphReadiness(state, pxPerMm) {
  if (state.view !== "profile") return "Morph is available for side photos.";
  const missing = morphRequiredLandmarks.filter(id => !state.landmarks[id]);
  if (missing.length) return `Place these profile points first: ${missing.join(", ")}.`;
  if (!Number.isFinite(pxPerMm) || pxPerMm <= 0) return "Calibrate a known distance on the side photo before entering movements in millimeters.";
  const required = state.profileReferencePlane === "estimated-fh" ? ["Ex", "Trg"] : state.profileReferencePlane === "trg-or" ? ["Trg", "Or"] : [];
  if (required.some(id => !state.landmarks[id])) return `Place ${required.join(" and ")} for the selected reference plane, or choose analysis horizontal.`;
  return null;
}

export function morphMeasurements(state, landmarks, pxPerMm) {
  // Freeze the baseline reference plane and calibration for a fair before/after
  // comparison. The changed face must not redefine the ruler or head position.
  const labels = { "analysis-horizontal": "analysis horizontal", "estimated-fh": "Estimated FH (Ex–Trg)", "trg-or": "Trg–Or photographic reference" };
  return calculateMeasurements("profile", landmarks,
    orientPointsToProfileReference(anatomical(state, landmarks), morphReferenceAngle(state)),
    pxPerMm, labels[state.profileReferencePlane] || "analysis horizontal",
    { referencePlaneId: state.profileReferencePlane });
}
