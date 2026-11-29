const finite = (value) => Number.isFinite(Number(value));

export const harmonyView = (view) => (view === "profile" ? "side" : view);

export function validateHarmonyProfile(profile) {
  if (
    profile?.schema !== "dacho-harmony-reference-profile" ||
    profile.version !== 1 ||
    !profile.id
  )
    return false;
  if (
    profile.curveSemantics?.scoringCurve !==
      "signed weighted score contribution" ||
    profile.curveSemantics?.outOfDomain !== "nearest endpoint score"
  )
    return false;
  for (const view of ["front", "side"]) {
    if (
      !profile.measurements?.[view] ||
      typeof profile.measurements[view] !== "object"
    )
      return false;
    for (const entry of Object.values(profile.measurements[view])) {
      if (
        !Array.isArray(entry.idealRanges) ||
        !entry.idealRanges.length ||
        !finite(entry.domain?.min) ||
        !finite(entry.domain?.max)
      )
        return false;
      if (entry.domain.min >= entry.domain.max) return false;
      if (
        !entry.idealRanges.every(
          (range) =>
            finite(range.min) && finite(range.max) && range.min <= range.max,
        )
      )
        return false;
      for (const curve of [entry.displayCurve, entry.scoringCurve]) {
        if (
          curve?.type !== "piecewise-cubic-bezier" ||
          !finite(curve.minScore) ||
          !finite(curve.maxScore) ||
          !finite(curve.nominalMaxScore) ||
          curve.minScore >= curve.maxScore ||
          !Array.isArray(curve.points) ||
          curve.points.length < 2
        )
          return false;
        if (
          !curve.points.every(
            (point) =>
              finite(point.x) &&
              finite(point.y) &&
              point.left?.length === 2 &&
              point.right?.length === 2 &&
              [...point.left, ...point.right].every(finite),
          )
        )
          return false;
      }
    }
  }
  return true;
}

export const isWithinIdealRanges = (value, ranges = []) =>
  finite(value) &&
  ranges.some(
    (range) =>
      Number(value) >= Number(range.min) && Number(value) <= Number(range.max),
  );

export const harmonyScoreBand = (score) =>
  score >= 9.5
    ? "excellent"
    : score >= 8
      ? "good"
      : score >= 6
        ? "fair"
        : "low";

export const harmonyUnitSymbol = (unit) =>
  ({ ratio: "×", percent: "%", deg: "°", mm: "mm" })[unit] || unit || "";
export const harmonyPrecision = (unit) => (unit === "ratio" ? 3 : 1);

export function formatHarmonyValue(value, unit) {
  if (!finite(value)) return "—";
  const suffix = harmonyUnitSymbol(unit);
  return `${Number(value).toFixed(harmonyPrecision(unit))}${suffix === "×" ? "×" : suffix ? ` ${suffix}` : ""}`;
}

export function formatIdealRanges(ranges, unit) {
  return (ranges || [])
    .map(
      (range) =>
        `${formatHarmonyValue(range.min, unit)}–${formatHarmonyValue(range.max, unit)}`,
    )
    .join(" or ");
}

const cubic = (start, control1, control2, end, time) => {
  const inverse = 1 - time;
  return (
    inverse ** 3 * start +
    3 * inverse ** 2 * time * control1 +
    3 * inverse * time ** 2 * control2 +
    time ** 3 * end
  );
};

export function harmonyScoreAt(curve, value) {
  const points = curve.points;
  const target = Number(value);
  if (target <= points[0].x) return points[0].y;
  if (target >= points.at(-1).x) return points.at(-1).y;
  const nextIndex = points.findIndex((point) => point.x >= target);
  const before = points[nextIndex - 1];
  const after = points[nextIndex];
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const midpoint = (low + high) / 2;
    const x = cubic(
      before.x,
      before.right[0],
      after.left[0],
      after.x,
      midpoint,
    );
    if (x < target) low = midpoint;
    else high = midpoint;
  }
  const time = (low + high) / 2;
  return cubic(before.y, before.right[1], after.left[1], after.y, time);
}

export function buildHarmonyPlot(
  entry,
  curve = entry.scoringCurve,
  {
    width = 640,
    height = 300,
    padding = { left: 44, right: 20, top: 20, bottom: 32 },
    sampleCount = 0,
  } = {},
) {
  const xMin = Number(entry.domain.min);
  const xMax = Number(entry.domain.max);
  const yMin = Number(curve.minScore);
  const yMax = Number(curve.maxScore);
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const scaleX = (value) =>
    padding.left + ((Number(value) - xMin) / (xMax - xMin)) * plotWidth;
  const scaleY = (value) =>
    padding.top + (1 - (Number(value) - yMin) / (yMax - yMin)) * plotHeight;
  const point = (values) =>
    `${scaleX(values[0]).toFixed(2)} ${scaleY(values[1]).toFixed(2)}`;
  const points = curve.points;
  let path;
  if (sampleCount >= 2) {
    const samples = Array.from({ length: sampleCount + 1 }, (_, index) => {
      const x = xMin + ((xMax - xMin) * index) / sampleCount;
      return { x: scaleX(x), y: scaleY(harmonyScoreAt(curve, x)) };
    });
    path = samples
      .map(
        (sample, index) =>
          `${index ? "L" : "M"} ${sample.x.toFixed(2)} ${sample.y.toFixed(2)}`,
      )
      .join(" ");
  } else {
    path = `M ${scaleX(points[0].x).toFixed(2)} ${scaleY(points[0].y).toFixed(2)}`;
    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];
      path += ` C ${point(previous.right)}, ${point(current.left)}, ${scaleX(current.x).toFixed(2)} ${scaleY(current.y).toFixed(2)}`;
    }
  }
  const clampX = (value) =>
    Math.max(padding.left, Math.min(width - padding.right, scaleX(value)));
  const bands = entry.idealRanges.map((range) => ({
    x: clampX(range.min),
    width: Math.max(1, clampX(range.max) - clampX(range.min)),
    label: range.label || "Ideal",
  }));
  const baseline = scaleY(yMin).toFixed(2);
  const areaPath = `${path} L ${(padding.left + plotWidth).toFixed(2)} ${baseline} L ${padding.left.toFixed(2)} ${baseline} Z`;
  return {
    path,
    areaPath,
    bands,
    scaleX,
    scaleY,
    clampX,
    bounds: {
      x: padding.left,
      y: padding.top,
      width: plotWidth,
      height: plotHeight,
    },
    yMin,
    yMax,
  };
}
