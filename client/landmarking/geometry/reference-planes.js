import { anatomicalToImage } from "./transforms.js?v=6";
import { calculateFrankfortEstimate } from "./frankfort.js?v=6";

export function profileReferenceAngleDegrees(state, anatomicalPoints) {
  if (state.profileReferencePlane === "estimated-fh")
    return (
      calculateFrankfortEstimate(anatomicalPoints, state.frankfortEstimate)
        ?.estimatedFHAngleDeg || 0
    );
  if (
    state.profileReferencePlane === "trg-or" &&
    anatomicalPoints.Trg &&
    anatomicalPoints.Or
  ) {
    return (
      (Math.atan2(
        anatomicalPoints.Or.y - anatomicalPoints.Trg.y,
        anatomicalPoints.Or.x - anatomicalPoints.Trg.x,
      ) *
        180) /
      Math.PI
    );
  }
  return 0;
}

export function orientPointsToProfileReference(points, angleDegrees) {
  const radians = (angleDegrees * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return Object.fromEntries(
    Object.entries(points).map(([id, point]) => [
      id,
      {
        x: point.x * cosine + point.y * sine,
        y: -point.x * sine + point.y * cosine,
      },
    ]),
  );
}

export function referencePointToImage(point, state, angleDegrees) {
  const radians = (angleDegrees * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const anatomical = {
    x: point.x * cosine - point.y * sine,
    y: point.x * sine + point.y * cosine,
  };
  return anatomicalToImage(
    anatomical,
    state.image,
    state.transform,
    state.view,
    state.profileFacing,
  );
}

/** N′-perpendicular through soft-tissue N, perpendicular to the selected profile reference plane. */
export function nPerpendicularLineInImage(
  state,
  anatomicalPoints,
  length = null,
) {
  if (state.view !== "profile" || !anatomicalPoints.N) return null;
  const radians =
    (profileReferenceAngleDegrees(state, anatomicalPoints) * Math.PI) / 180;
  const extent = length || Math.max(state.image.width, state.image.height) * 2;
  const direction = {
    x: -Math.sin(radians) * extent,
    y: Math.cos(radians) * extent,
  };
  const center = anatomicalPoints.N;
  return {
    start: anatomicalToImage(
      { x: center.x - direction.x, y: center.y - direction.y },
      state.image,
      state.transform,
      state.view,
      state.profileFacing,
    ),
    end: anatomicalToImage(
      { x: center.x + direction.x, y: center.y + direction.y },
      state.image,
      state.transform,
      state.view,
      state.profileFacing,
    ),
  };
}
