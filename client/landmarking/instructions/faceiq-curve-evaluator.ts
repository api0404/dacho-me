export type CurvePoint = {
  x: number;
  y: number;
  leftHandleX: number;
  leftHandleY: number;
  rightHandleX: number;
  rightHandleY: number;
  fixed?: boolean;
};

function cubic(a: number, b: number, c: number, d: number, t: number): number {
  const mt = 1 - t;
  return (
    mt * mt * mt * a + 3 * mt * mt * t * b + 3 * mt * t * t * c + t * t * t * d
  );
}

/**
 * Evaluates FaceIQ's piecewise cubic-Bezier score curve at measurement x.
 *
 * Segment i -> i+1 uses:
 * P0 = point[i]
 * P1 = point[i].rightHandle
 * P2 = point[i+1].leftHandle
 * P3 = point[i+1]
 *
 * The x-coordinate is inverted numerically because the Bezier parameter t
 * is not generally equal to the normalized x position.
 */
export function evaluateFaceIqCurve(points: CurvePoint[], x: number): number {
  if (!points.length) throw new Error("Curve has no points");
  if (points.length === 1) return points[0].y;

  if (x <= points[0].x) return points[0].y;
  if (x >= points[points.length - 1].x) return points[points.length - 1].y;

  let i = 0;
  while (i < points.length - 1 && x > points[i + 1].x) i++;

  const p0 = points[i];
  const p3 = points[i + 1];

  // Monotonic-x curves: binary search t such that BezierX(t) ~= x.
  let lo = 0;
  let hi = 1;
  let t = 0.5;

  for (let iter = 0; iter < 60; iter++) {
    t = (lo + hi) / 2;
    const bx = cubic(p0.x, p0.rightHandleX, p3.leftHandleX, p3.x, t);

    if (bx < x) lo = t;
    else hi = t;
  }

  return cubic(p0.y, p0.rightHandleY, p3.leftHandleY, p3.y, t);
}
