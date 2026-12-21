import { calendarDay } from "../../shared/calendar.ts";
export type Grain = "day" | "week" | "month" | "training_session";
export type Mode = "query" | "correlate" | "discover";
export type Operation = "sum" | "avg" | "min" | "max";
export type Filters = {
  exerciseVariantId?: string;
  category?: string;
  studioId?: number;
  foodId?: string;
};
export type Expression = {
  metric: string;
  aggregation?: Operation;
  filters?: Filters;
  window?: { days: number; excludeCurrent: boolean };
  lagDays?: number;
};
export type Metric = {
  id: string;
  label: string;
  unit: string;
  source: string;
  description: string;
  version: string;
  nativeGrain: "day" | "training_session";
  allowedAggregations: Operation[];
  defaultAggregation: Operation;
  filters: string[];
  supportsRolling: boolean;
  supportsLag: boolean;
  observedDays?: number;
  timezone?: string | null;
};
export type Draft = {
  mode: Mode;
  start: string;
  end: string;
  grain: Grain;
  x: Expression;
  y: Expression;
  second: boolean;
  groupBy: "" | "weekday";
  discoveryMetrics: string[];
  exerciseVariantId: string;
};
export type Saved = { id: string; name: string; draft: Draft };
export type Point = {
  value: number | null;
  observed: number;
  expected: number;
  incomplete: number;
  unknownCompleteness: number;
};
export type Row = { key: string; day: string; end?: string; points: Point[] };
export type Pair = { key: string; day: string; x: number; y: number };
export type Page<T> = { items: T[]; total: number; nextOffset: number | null };
export type Metadata = {
  expression: Expression;
  definition: Metric;
  unit: string;
  warnings: string[];
  sourceRange: { start: string; end: string };
  lastObservationDay: string | null;
  coverage: {
    observedAnchors: number;
    eligibleAnchors: number;
    observedSourceSamples: number;
    expectedSourceSamples: number;
    incompleteSourceSamples: number;
    unknownCompletenessSamples: number;
  };
};
export type QueryResult = Page<Row> & {
  start: string;
  end: string;
  grain: Grain;
  groupBy?: string;
  timezone: string;
  metrics: Metadata[];
};
export type CorrelationResult = {
  start: string;
  end: string;
  grain: Grain;
  timezone: string;
  metrics: Metadata[];
  statistics: Record<
    string,
    { coefficient: number | null; reason: string | null }
  >;
  pairedSamples: number;
  eligibleSamples: number;
  excludedSamples: number;
  missingX: number;
  missingY: number;
  warnings: string[];
  pairs?: Page<Pair>;
};
export type Cell = {
  x: string;
  y: string;
  pearson: number | null;
  spearman: number | null;
  pairedSamples: number;
  coverage: number;
  status: string;
};
export type Insight = {
  id: string;
  label: string;
  kind: string;
  x: Expression;
  y: Expression;
  grain: Grain;
  start?: string;
  end?: string;
  pearson: number | null;
  spearman: number | null;
  pairedSamples: number;
  eligibleSamples: number;
  coverage: number;
  score: number | null;
  reasons: string[];
  temporal: {
    split: string;
    early: { samples: number; spearman: number | null };
    late: { samples: number; spearman: number | null };
  };
  firstDifferences: { samples: number; pearson: number | null };
};
export type DiscoveryResult = {
  start: string;
  end: string;
  policy: {
    version: string;
    minPairs: number;
    minCoverage: number;
    minHalfPairs: number;
  };
  family: {
    selectedMetrics: number;
    possiblePairs: number;
    dailyTested: number;
    curatedSelected: number;
    curatedTested: number;
    rankedCandidates: number;
  };
  metrics: Metric[];
  matrix: Cell[];
  insights: Insight[];
  failures: { id: string; reason: string }[];
  warnings: string[];
};
export const format = (value: number | null | undefined, digits = 2) =>
  value == null
    ? "—"
    : new Intl.NumberFormat(undefined, {
        maximumFractionDigits: digits,
      }).format(value);
export const percent = (value: number) => format(value * 100, 0) + "%";
export function dateAt(offset = 0) {
  const current = calendarDay();
  const d = new Date(current + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
export function normalizeExpression(e: Expression): Expression {
  const filters = Object.fromEntries(
    Object.entries(e.filters ?? {}).filter(
      ([, v]) => v !== undefined && v !== "",
    ),
  );
  return {
    metric: e.metric,
    ...(e.aggregation && { aggregation: e.aggregation }),
    ...(Object.keys(filters).length && { filters }),
    ...(e.window && { window: e.window }),
    lagDays: e.lagDays ?? 0,
  };
}
export function payload(d: Draft, offset = 0) {
  const range = { start: d.start, end: d.end };
  if (d.mode === "discover")
    return {
      range,
      ...(d.discoveryMetrics.length && { metrics: d.discoveryMetrics }),
      ...(d.exerciseVariantId && { exerciseVariantId: d.exerciseVariantId }),
      limit: 12,
    };
  const common = { range, grain: d.grain, limit: 50, offset };
  if (d.mode === "correlate")
    return {
      ...common,
      x: normalizeExpression(d.x),
      y: normalizeExpression(d.y),
      includePairs: true,
    };
  return {
    ...common,
    metrics: [
      normalizeExpression(d.x),
      ...(d.second ? [normalizeExpression(d.y)] : []),
    ],
    ...(d.groupBy && { groupBy: d.groupBy }),
  };
}
export function bounds(values: number[]): [number, number] {
  if (!values.length) return [0, 1];
  const lo = Math.min(...values),
    hi = Math.max(...values);
  if (lo === hi) {
    const pad = Math.max(1, Math.abs(lo) * 0.05);
    return [lo - pad, hi + pad];
  }
  const pad = (hi - lo) * 0.06;
  return [lo - pad, hi + pad];
}
export function lineSegments(
  values: (number | null)[],
  width = 520,
  height = 170,
) {
  const [lo, hi] = bounds(values.filter((v): v is number => v !== null));
  const segments: string[] = [];
  let current: string[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (current.length) segments.push(current.join(" "));
      current = [];
      return;
    }
    current.push(
      (values.length === 1
        ? width / 2
        : (i * width) / (values.length - 1)
      ).toFixed(2) +
        "," +
        (height - ((v - lo) / (hi - lo)) * height).toFixed(2),
    );
  });
  if (current.length) segments.push(current.join(" "));
  return { lo, hi, segments };
}
export function scatter(pairs: Pair[], width = 520, height = 190) {
  const [xmin, xmax] = bounds(pairs.map((p) => p.x)),
    [ymin, ymax] = bounds(pairs.map((p) => p.y));
  return {
    xmin,
    xmax,
    ymin,
    ymax,
    points: pairs.map((p) => ({
      ...p,
      cx: ((p.x - xmin) / (xmax - xmin)) * width,
      cy: height - ((p.y - ymin) / (ymax - ymin)) * height,
    })),
  };
}
export function matrixCell(cells: Cell[], x: string, y: string) {
  return cells.find(
    (c) => (c.x === x && c.y === y) || (c.x === y && c.y === x),
  );
}
export const storageKey = (user: string) =>
  "dacho-analytics-definitions:v1:" + user;
export function readSaved(
  storage: Pick<Storage, "getItem">,
  user: string,
): Saved[] {
  try {
    const items = JSON.parse(storage.getItem(storageKey(user)) ?? "[]");
    return Array.isArray(items)
      ? items
          .filter(
            (i: Saved) =>
              typeof i?.id === "string" &&
              typeof i?.name === "string" &&
              i.draft &&
              ["query", "correlate", "discover"].includes(i.draft.mode),
          )
          .slice(0, 20)
      : [];
  } catch {
    return [];
  }
}
