import { faceIqSpec } from "./faceiq-spec.generated.js?v=7";

export const frontLandmarks = faceIqSpec.landmarks.front;
export const canonicalProfileLandmarks = faceIqSpec.landmarks.side;
export const profileLandmarks = canonicalProfileLandmarks;
export const canonicalLandmarksForView = (view) =>
  view === "profile" || view === "side"
    ? canonicalProfileLandmarks
    : frontLandmarks;
export const landmarksForView = (view) =>
  view === "profile" || view === "side" ? profileLandmarks : frontLandmarks;
export { faceIqSpec };
