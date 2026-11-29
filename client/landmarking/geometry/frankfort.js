import { anatomicalToImage } from "./transforms.js?v=6";

export const DEFAULT_FRANKFORT_OFFSET_DEGREES = 17.6;

export const defaultFrankfortEstimateSettings = () => ({
  method: "exocanthion-tragion",
  offsetDegrees: DEFAULT_FRANKFORT_OFFSET_DEGREES,
  source: "population-default",
  note: "",
});

export const normalizeAngleDegrees = (value) => {
  let angle = value % 360;
  if (angle > 180) angle -= 360;
  if (angle <= -180) angle += 360;
  return angle;
};

/** Ex–Trg is measured from posterior Trg toward anterior Ex in anatomical coordinates. */
export function calculateFrankfortEstimate(
  anatomicalPoints,
  settings = defaultFrankfortEstimateSettings(),
) {
  if (!anatomicalPoints.Ex || !anatomicalPoints.Trg) return null;
  const exTrgAngleDeg =
    (Math.atan2(
      anatomicalPoints.Ex.y - anatomicalPoints.Trg.y,
      anatomicalPoints.Ex.x - anatomicalPoints.Trg.x,
    ) *
      180) /
    Math.PI;
  const offsetDegrees = Number.isFinite(Number(settings.offsetDegrees))
    ? Number(settings.offsetDegrees)
    : DEFAULT_FRANKFORT_OFFSET_DEGREES;
  return {
    exTrgAngleDeg: normalizeAngleDegrees(exTrgAngleDeg),
    estimatedFHAngleDeg: normalizeAngleDegrees(exTrgAngleDeg - offsetDegrees),
  };
}

export function rotateAnatomicalPointsToEstimatedFH(
  points,
  estimatedFHAngleDeg,
) {
  if (!Number.isFinite(estimatedFHAngleDeg)) return points;
  const radians = (estimatedFHAngleDeg * Math.PI) / 180;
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

export function estimatedFHLineInImage(state, anatomicalPoints, length = null) {
  const estimate = calculateFrankfortEstimate(
    anatomicalPoints,
    state.frankfortEstimate,
  );
  if (!estimate || !anatomicalPoints.Trg) return null;
  const radians = (estimate.estimatedFHAngleDeg * Math.PI) / 180;
  const extent = length || Math.max(state.image.width, state.image.height) * 2;
  const direction = {
    x: Math.cos(radians) * extent,
    y: Math.sin(radians) * extent,
  };
  const center = anatomicalPoints.Trg;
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
    ...estimate,
  };
}
