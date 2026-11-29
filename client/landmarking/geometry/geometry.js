/** Pure geometry helpers. Coordinates are floating-point image pixels. */
export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

export function angle(a, vertex, c) {
  const ab = { x: a.x - vertex.x, y: a.y - vertex.y };
  const cb = { x: c.x - vertex.x, y: c.y - vertex.y };
  const denominator = Math.hypot(ab.x, ab.y) * Math.hypot(cb.x, cb.y);
  if (!denominator) return Number.NaN;
  const cosine = Math.max(
    -1,
    Math.min(1, (ab.x * cb.x + ab.y * cb.y) / denominator),
  );
  return (Math.acos(cosine) * 180) / Math.PI;
}

export const horizontalDistance = (a, b) => Math.abs(b.x - a.x);
export const verticalDistance = (a, b) => Math.abs(b.y - a.y);
export const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const ratio = (a, b) => (b === 0 ? Number.NaN : a / b);

export function lineThrough(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!length) return null;
  return { a: dy / length, b: -dx / length, c: (dx * a.y - dy * a.x) / length };
}

export function distancePointToLine(point, line, signed = false) {
  if (!line) return Number.NaN;
  const value = line.a * point.x + line.b * point.y + line.c;
  return signed ? value : Math.abs(value);
}

export function projectPointOntoLine(point, line) {
  if (!line) return null;
  const d = line.a * point.x + line.b * point.y + line.c;
  return { x: point.x - line.a * d, y: point.y - line.b * d };
}

export function lineIntersection(first, second) {
  if (!first || !second) return null;
  const determinant = first.a * second.b - second.a * first.b;
  if (Math.abs(determinant) < 1e-12) return null;
  return {
    x: (first.b * second.c - second.b * first.c) / determinant,
    y: (first.c * second.a - second.c * first.a) / determinant,
  };
}

export function angleBetweenLines(first, second) {
  if (!first || !second) return Number.NaN;
  const dot = first.a * second.a + first.b * second.b;
  return (Math.acos(Math.max(-1, Math.min(1, Math.abs(dot)))) * 180) / Math.PI;
}

export function signedAngle(first, second) {
  const cross = first.x * second.y - first.y * second.x;
  const dot = first.x * second.x + first.y * second.y;
  return (Math.atan2(cross, dot) * 180) / Math.PI;
}

export function signedPerpendicularDistance(
  point,
  line,
  positiveDirection = { x: 1, y: 0 },
) {
  if (!line) return Number.NaN;
  let value = distancePointToLine(point, line, true);
  if (line.a * positiveDirection.x + line.b * positiveDirection.y < 0)
    value *= -1;
  return value;
}

export function rotatePoint(point, degrees, origin = { x: 0, y: 0 }) {
  const radians = (degrees * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const x = point.x - origin.x;
  const y = point.y - origin.y;
  return {
    x: origin.x + x * cosine - y * sine,
    y: origin.y + x * sine + y * cosine,
  };
}

export function transformPoint(point, transform = {}) {
  const origin = transform.origin || { x: 0, y: 0 };
  const scaled = {
    x: origin.x + (point.x - origin.x) * (transform.scaleX ?? 1),
    y: origin.y + (point.y - origin.y) * (transform.scaleY ?? 1),
  };
  const rotated = rotatePoint(scaled, transform.rotationDegrees || 0, origin);
  return {
    x: rotated.x + (transform.translateX || 0),
    y: rotated.y + (transform.translateY || 0),
  };
}

export function signedAngleFromHorizontal(a, b) {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}
