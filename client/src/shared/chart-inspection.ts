export type ChartPoint = {
  x: number;
  y?: number;
  label: string;
  values: readonly string[];
};

// Prefer the nearest time coordinate; use vertical distance for points at the same time.
export function nearestChartPoint(
  points: readonly { x: number; y?: number }[],
  x: number,
  y: number,
): number | null {
  let nearest: number | null = null;
  let distance = Infinity,
    vertical = Infinity;
  points.forEach((point, index) => {
    const dx = Math.abs(point.x - x);
    const dy = point.y === undefined ? Infinity : Math.abs(point.y - y);
    if (dx < distance || (dx === distance && dy < vertical)) {
      nearest = index;
      distance = dx;
      vertical = dy;
    }
  });
  return nearest;
}

export function chartKeyIndex(
  key: string,
  active: number | null,
  count: number,
): number | null {
  if (!count || key === "Escape") return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowLeft")
    return active === null ? count - 1 : Math.max(0, active - 1);
  if (key === "ArrowRight")
    return active === null ? 0 : Math.min(count - 1, active + 1);
  return active;
}
