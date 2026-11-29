import { imageToNormalized } from "../geometry/coordinates.js?v=6";
import { imageToAnatomical } from "../geometry/transforms.js?v=6";
import {
  calculateFrankfortEstimate,
  defaultFrankfortEstimateSettings,
} from "../geometry/frankfort.js?v=6";
import {
  calculateDerivedConstructions,
  serializeDerivedConstructions,
} from "../geometry/derived.js?v=7";
import {
  orientPointsToProfileReference,
  profileReferenceAngleDegrees,
} from "../geometry/reference-planes.js?v=6";

const rounded = (value, places = 8) => Number(value.toFixed(places));

export function buildExportData(state, measurements, options = {}) {
  const landmarks = {};
  const anatomicalPoints = {};
  for (const [id, point] of Object.entries(state.landmarks)) {
    const normalized = imageToNormalized(point, state.image);
    const anatomical = imageToAnatomical(
      point,
      state.image,
      state.transform,
      state.view,
      state.profileFacing,
    );
    anatomicalPoints[id] = anatomical;
    landmarks[id] = {
      xPx: rounded(point.x),
      yPx: rounded(point.y),
      xNormalized: rounded(normalized.x),
      yNormalized: rounded(normalized.y),
      anatomical: { x: rounded(anatomical.x), y: rounded(anatomical.y) },
    };
  }
  const frankfortSettings = {
    ...defaultFrankfortEstimateSettings(),
    ...(state.frankfortEstimate || {}),
  };
  const estimate =
    state.view === "profile"
      ? calculateFrankfortEstimate(anatomicalPoints, frankfortSettings)
      : null;
  const referenceAngle =
    state.view === "profile"
      ? profileReferenceAngleDegrees(state, anatomicalPoints)
      : 0;
  const measurementPoints =
    state.view === "profile"
      ? orientPointsToProfileReference(anatomicalPoints, referenceAngle)
      : anatomicalPoints;
  const derivedConstructions = serializeDerivedConstructions(
    calculateDerivedConstructions(measurementPoints),
  );
  const exportedMeasurements = {};
  for (const [id, result] of Object.entries(measurements)) {
    exportedMeasurements[id] = {
      status: result.status,
      value: result.value == null ? null : rounded(result.value),
      unit: result.unit,
      type: result.type,
      definition: result.formula,
      requiredLandmarks: result.requiredLandmarks,
      derivedConstructions: result.derivedConstructions || [],
      referencePlane: result.referencePlane || null,
      signConvention: result.signConvention || null,
      ...(result.missingLandmarks?.length
        ? { missingLandmarks: result.missingLandmarks }
        : {}),
      ...(result.error ? { error: result.error } : {}),
    };
  }
  return {
    schema: "dacho-landmarking",
    version: 1,
    exportedAt: new Date().toISOString(),
    projectSlug: options.projectSlug || null,
    view: state.view,
    profileFacing: state.view === "profile" ? state.profileFacing : undefined,
    image: {
      width: state.image.width,
      height: state.image.height,
      filename: state.image.filename,
    },
    analysisTransform: { ...state.transform },
    calibration: { ...state.calibration },
    workflow: { ...state.workflow },
    measurementSpec: { schema: "dacho-faceiq-landmarking-spec", version: 1 },
    measurementReferencePlane:
      state.view === "profile" ? state.profileReferencePlane : undefined,
    frankfortEstimate:
      state.view === "profile"
        ? {
            method: "exocanthion-tragion",
            exTrgAngleDeg: estimate ? rounded(estimate.exTrgAngleDeg) : null,
            offsetDeg: rounded(Number(frankfortSettings.offsetDegrees)),
            offsetSource: frankfortSettings.source,
            estimatedFHAngleDeg: estimate
              ? rounded(estimate.estimatedFHAngleDeg)
              : null,
            ...(frankfortSettings.note ? { note: frankfortSettings.note } : {}),
          }
        : undefined,
    coordinateSystems: {
      original: "+x right, +y down, origin at image top-left",
      anatomical:
        "+x anterior (profile) / image-right (front), +y superior, origin at transform origin",
    },
    landmarks,
    derivedConstructions: {
      coordinateSystem:
        state.view === "profile" ? "reference-plane-oriented" : "anatomical",
      values: derivedConstructions,
    },
    referencePlanes:
      state.view === "profile"
        ? {
            selected: state.profileReferencePlane,
            selectedAngleDeg: rounded(referenceAngle),
            analysisHorizontal: { angleDeg: 0 },
            trgOrPhotographic:
              anatomicalPoints.Trg && anatomicalPoints.Or
                ? {
                    angleDeg: rounded(
                      (Math.atan2(
                        anatomicalPoints.Or.y - anatomicalPoints.Trg.y,
                        anatomicalPoints.Or.x - anatomicalPoints.Trg.x,
                      ) *
                        180) /
                        Math.PI,
                    ),
                    landmarks: ["Trg", "Or"],
                  }
                : null,
            estimatedFrankfortExTrg: estimate
              ? {
                  angleDeg: rounded(estimate.estimatedFHAngleDeg),
                  rawExTrgAngleDeg: rounded(estimate.exTrgAngleDeg),
                  offsetDeg: rounded(Number(frankfortSettings.offsetDegrees)),
                  offsetSource: frankfortSettings.source,
                  note: frankfortSettings.note || null,
                }
              : null,
          }
        : undefined,
    measurements: exportedMeasurements,
  };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadJson(data, filename) {
  downloadBlob(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    filename,
  );
}
