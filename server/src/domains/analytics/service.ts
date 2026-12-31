import { accountTimezone } from "../../shared/account-calendar.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { shiftDay, today } from "../../shared/calendar.js";
import type { Scope } from "../integrations/oauth.js";
import {
  dates,
  localDays,
  pageInput,
  pageOf,
} from "../integrations/tool-contract.js";
import {
  catalog,
  chunkedRangeDays,
  isChunked,
  publicDefinition,
  type Definition,
} from "./catalog.js";
import {
  lazyTraining,
  readSeries,
  type Series,
  type Sample,
} from "./sources.js";
import { aggregate, pearson, spearman } from "./statistics.js";

export const expression = z.strictObject({
  metric: z.string().min(1).max(200),
  aggregation: z.enum(["sum", "avg", "min", "max"]).optional(),
  filters: z
    .strictObject({
      exerciseVariantId: z.string().min(1).max(1000).optional(),
      category: z.string().min(1).max(120).optional(),
      studioId: z.number().int().positive().optional(),
      foodId: z.string().min(1).max(200).optional(),
    })
    .optional(),
  window: z
    .strictObject({
      days: z.number().int().min(1).max(90),
      excludeCurrent: z.boolean().default(true),
    })
    .optional(),
  lagDays: z
    .number()
    .int()
    .min(-90)
    .max(90)
    .default(0)
    .describe("Positive uses earlier days; negative uses later days."),
});
export type Expression = z.infer<typeof expression>;
export const range = z.union([
  z.strictObject({ start: z.iso.date(), end: z.iso.date() }),
  z.strictObject({ lastDays: z.number().int().min(1).max(366) }),
]);
export const grain = z.enum(["day", "week", "month", "training_session"]);
type Grain = z.infer<typeof grain>;
export const pagination = {
  ...pageInput,
  limit: z.number().int().min(1).max(50).default(25),
};
export const common = { range, grain: grain.default("day"), ...pagination };
type Anchor = { day: string; key: string; days: string[] };
type Point = {
  value: number | null;
  observed: number;
  expected: number;
  incomplete: number;
  unknownCompleteness: number;
};
export function resolveRange(
  input: z.infer<typeof range>,
  localToday = today(),
) {
  const result =
    "lastDays" in input
      ? dates({
          start: shiftDay(localToday, 1 - input.lastDays),
          end: localToday,
        })
      : dates(input, 30, localToday);
  if (result.end > localToday)
    throw new HttpError(400, "Analytics cannot include future dates.");
  return result;
}
function findDefinition(definitions: Definition[], expr: Expression) {
  const m = definitions.find((d) => d.id === expr.metric);
  if (!m) throw new HttpError(404, "Metric is unavailable or not authorized.");
  if (expr.aggregation && !m.allowedAggregations.includes(expr.aggregation))
    throw new HttpError(400, "Aggregation is incompatible with metric.");
  const filters = expr.filters ?? {};
  for (const key of Object.keys(filters))
    if (!m.filters.includes(key))
      throw new HttpError(400, "Filter is incompatible with metric: " + key);
  for (const key of ["exerciseVariantId", "studioId", "foodId"] as const)
    if (m.filters.includes(key) && filters[key] === undefined)
      throw new HttpError(400, "Required filter: " + key);
  if (m.nativeGrain === "training_session" && (expr.window || expr.lagDays))
    throw new HttpError(
      400,
      "Session metric cannot use a calendar window or lag.",
    );
  return m;
}
function dayOffset(expr: Expression) {
  return -expr.lagDays - (expr.window?.excludeCurrent ? 1 : 0);
}
function makePoint(
  expr: Expression,
  m: Definition,
  index: Map<string, Sample[]>,
  anchor: Anchor,
  session: boolean,
): Point {
  const direct =
    session &&
    (m.nativeGrain === "training_session" ||
      (m.source === "journal" && !expr.window && !expr.lagDays));
  const operation = expr.aggregation ?? m.defaultAggregation;
  const usable = (s: Sample) =>
    s.complete !== false && Number.isFinite(s.value);
  let expected = 0,
    incomplete = 0,
    unknownCompleteness = 0,
    observed = 0;
  const values: number[] = [];
  if (direct) {
    expected = 1;
    const samples = index.get(anchor.key) ?? [];
    const valid = samples.filter(usable);
    incomplete = samples.filter((s) => s.complete === false).length;
    unknownCompleteness = valid.filter((s) => s.complete === null).length;
    observed = valid.length ? 1 : 0;
    const value = aggregate(
      valid.map((s) => s.value),
      operation,
    );
    if (value !== null) values.push(value);
  } else {
    for (const day of anchor.days) {
      const last = shiftDay(day, dayOffset(expr)),
        first = shiftDay(last, 1 - (expr.window?.days ?? 1));
      const days = localDays(first, last);
      expected += days.length;
      const window: number[] = [];
      for (const date of days) {
        const samples = index.get(date) ?? [];
        const valid = samples.filter(usable);
        if (samples.some((s) => s.complete === false)) incomplete++;
        if (valid.some((s) => s.complete === null)) unknownCompleteness++;
        const value = aggregate(
          valid.map((s) => s.value),
          operation,
        );
        if (value !== null) {
          observed++;
          window.push(value);
        }
      }
      // Never silently shorten a requested relative window.
      if (expr.window && window.length !== days.length) continue;
      const value = aggregate(window, operation);
      if (value !== null) values.push(value);
    }
  }
  return {
    value: aggregate(values, operation),
    observed,
    expected,
    incomplete,
    unknownCompleteness,
  };
}
function periodKey(day: string, grain: Grain) {
  if (grain === "week")
    return shiftDay(day, -((new Date(day + "T12:00Z").getUTCDay() + 6) % 7));
  if (grain === "month") return day.slice(0, 7) + "-01";
  return day;
}
export async function plan(
  user: string,
  has: (s: Scope) => boolean,
  expressions: Expression[],
  input: { range: z.infer<typeof range>; grain: Grain; groupBy?: "weekday" },
) {
  const timezone = await accountTimezone(user),
    localToday = today(timezone);
  const { start, end } = resolveRange(input.range, localToday);
  const definitions = await catalog(user, has);
  const resolved = expressions.map((expr) => ({
    expr,
    metric: findDefinition(definitions, expr),
  }));
  const session = input.grain === "training_session";
  if (input.groupBy && input.grain !== "day")
    throw new HttpError(400, "Weekday grouping requires day grain.");
  if (session && !has("training:read"))
    throw new HttpError(
      403,
      "Training read permission is required for session grain.",
    );
  if (
    session &&
    resolved.some(
      ({ expr, metric }) =>
        metric.nativeGrain === "day" &&
        metric.source !== "journal" &&
        !expr.window &&
        !expr.lagDays,
    )
  )
    throw new HttpError(
      400,
      "Session alignment of daily metrics requires an explicit window or lag.",
    );
  if (
    input.grain !== "day" &&
    !session &&
    expressions.some((e) => e.window || e.lagDays)
  )
    throw new HttpError(
      400,
      "Calendar windows and lags currently require day or training-session grain.",
    );
  const getTraining = lazyTraining(user, start, end);
  const anchors: Anchor[] = [];
  if (session) {
    const ids = [
      ...new Set(
        expressions.flatMap((e) =>
          e.filters?.exerciseVariantId ? [e.filters.exerciseVariantId] : [],
        ),
      ),
    ];
    if (ids.length > 1)
      throw new HttpError(
        400,
        "Session alignment requires one comparable exercise variant.",
      );
    for (const s of await getTraining())
      if (
        s.day &&
        s.day >= start &&
        s.day <= end &&
        (!ids.length || s.exercises.some((e) => e.series === ids[0]))
      )
        anchors.push({ day: s.day, key: s.id, days: [s.day] });
    anchors.sort(
      (a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key),
    );
    if (anchors.length > 1000)
      throw new HttpError(400, "Too many sessions; narrow the range.");
  } else {
    const groups = new Map<string, string[]>();
    for (const day of localDays(start, end)) {
      const key =
          input.groupBy === "weekday"
            ? String(((new Date(day + "T12:00Z").getUTCDay() + 6) % 7) + 1)
            : periodKey(day, input.grain),
        days = groups.get(key) ?? [];
      days.push(day);
      groups.set(key, days);
    }
    for (const [key, days] of [...groups].sort(([a], [b]) =>
      a.localeCompare(b),
    ))
      anchors.push({ key, day: days[0], days });
  }
  // Read only authorized providers and bounded date ranges. Sequential reads also
  // avoid overlapping queries on the transaction-bound PostgreSQL client.
  const loaded: {
    expr: Expression;
    metric: Definition;
    series: Series;
    index: Map<string, Sample[]>;
    sourceStart: string;
    sourceEnd: string;
  }[] = [];
  for (const { expr, metric } of resolved) {
    const first = shiftDay(
      start,
      dayOffset(expr) + 1 - (expr.window?.days ?? 1),
    );
    const last = shiftDay(end, dayOffset(expr));
    const journalSession =
      session && metric.source === "journal" && !expr.window && !expr.lagDays;
    const sourceEnd = last > localToday ? localToday : last;
    if (first > sourceEnd)
      throw new HttpError(
        400,
        "Requested alignment has no elapsed source dates.",
      );
    const chunked = isChunked(metric);
    if (chunked && sourceEnd > shiftDay(first, chunkedRangeDays - 1))
      throw new HttpError(
        400,
        `Place and digital sources allow at most ${chunkedRangeDays} days including lookback.`,
      );
    let series: Series | undefined;
    for (let cursor = first; cursor <= sourceEnd;) {
      const bound =
        chunked && shiftDay(cursor, 29) < sourceEnd
          ? shiftDay(cursor, 29)
          : sourceEnd;
      const part = await readSeries(
        user,
        metric,
        expr.filters ?? {},
        cursor,
        bound,
        journalSession,
        getTraining,
      );
      if (!series) series = { ...part, samples: [...part.samples] };
      else {
        if (series.timezone !== part.timezone || series.unit !== part.unit)
          throw new HttpError(
            400,
            "Inconsistent source semantics across query windows.",
          );
        series.samples.push(...part.samples);
        series.warnings = [...new Set([...series.warnings, ...part.warnings])];
      }
      cursor = shiftDay(bound, 1);
    }
    if (!series) throw new HttpError(400, "No source range.");
    if (series.samples.length > 5000)
      throw new HttpError(400, "Too many observations; narrow the range.");
    const direct =
      session && (metric.nativeGrain === "training_session" || journalSession);
    const index = new Map<string, Sample[]>();
    for (const sample of series.samples) {
      const key = direct ? sample.key : sample.day,
        values = index.get(key) ?? [];
      values.push(sample);
      index.set(key, values);
    }
    loaded.push({ expr, metric, series, index, sourceStart: first, sourceEnd });
  }
  const timezones = [...new Set(loaded.map((x) => x.series.timezone))];
  if (session) timezones.push(timezone);
  if (new Set(timezones).size > 1)
    throw new HttpError(
      400,
      "Metric calendar timezones differ; no implicit timezone conversion.",
    );
  const rows = anchors.map((a) => ({
    key: a.key,
    day: a.day,
    end: a.days.at(-1),
    points: loaded.map(({ expr, metric, index }) =>
      makePoint(expr, metric, index, a, session),
    ),
  }));
  return {
    start,
    end,
    grain: input.grain,
    ...(input.groupBy && { groupBy: input.groupBy }),
    timezone: timezones[0] ?? timezone,
    rows,
    metrics: loaded.map(
      ({ expr, metric, series, sourceStart, sourceEnd }, i) => ({
        expression: expr,
        definition: publicDefinition(metric),
        unit: series.unit,
        warnings: series.warnings,
        sourceRange: { start: sourceStart, end: sourceEnd },
        lastObservationDay: series.samples.reduce<string | null>(
          (latest, s) => (latest === null || s.day > latest ? s.day : latest),
          null,
        ),
        coverage: {
          observedAnchors: rows.filter((r) => r.points[i].value !== null)
            .length,
          eligibleAnchors: rows.length,
          observedSourceSamples: rows.reduce(
            (sum, r) => sum + r.points[i].observed,
            0,
          ),
          expectedSourceSamples: rows.reduce(
            (sum, r) => sum + r.points[i].expected,
            0,
          ),
          incompleteSourceSamples: rows.reduce(
            (sum, r) => sum + r.points[i].incomplete,
            0,
          ),
          unknownCompletenessSamples: rows.reduce(
            (sum, r) => sum + r.points[i].unknownCompleteness,
            0,
          ),
        },
      }),
    ),
  };
}

export const queryInput = {
  ...common,
  groupBy: z.literal("weekday").optional(),
  metrics: z.array(expression).min(1).max(8),
};
export const correlationInput = {
  ...common,
  x: expression,
  y: expression,
  method: z
    .array(z.enum(["pearson", "spearman"]))
    .min(1)
    .max(2)
    .default(["pearson", "spearman"]),
  includePairs: z.boolean().default(false),
};
const querySchema = z.strictObject(queryInput),
  correlationSchema = z.strictObject(correlationInput);
export type QueryInput = z.infer<typeof querySchema>;
export type CorrelationInput = z.infer<typeof correlationSchema>;
export async function queryMetrics(
  user: string,
  has: (s: Scope) => boolean,
  input: QueryInput,
) {
  const { rows, ...metadata } = await plan(user, has, input.metrics, input);
  return { ...metadata, ...pageOf(rows, input) };
}
export async function correlateMetrics(
  user: string,
  has: (s: Scope) => boolean,
  input: CorrelationInput,
) {
  const { rows, ...metadata } = await plan(
    user,
    has,
    [input.x, input.y],
    input,
  );
  const pairs = rows.flatMap((row) =>
    row.points[0].value !== null && row.points[1].value !== null
      ? [
          {
            key: row.key,
            day: row.day,
            x: row.points[0].value,
            y: row.points[1].value,
          },
        ]
      : [],
  );
  const statistics = Object.fromEntries(
    [...new Set(input.method)].map((method) => {
      const coefficient =
        method === "pearson" ? pearson(pairs) : spearman(pairs);
      return [
        method,
        {
          coefficient,
          reason:
            coefficient !== null
              ? null
              : pairs.length < 3
                ? "insufficient_pairs"
                : "constant_or_invalid_series",
        },
      ];
    }),
  );
  return {
    ...metadata,
    statistics,
    pairedSamples: pairs.length,
    eligibleSamples: rows.length,
    excludedSamples: rows.length - pairs.length,
    missingX: rows.filter((r) => r.points[0].value === null).length,
    missingY: rows.filter((r) => r.points[1].value === null).length,
    warnings: [
      "Association is not causation. Serial dependence and overlapping windows can inflate apparent relationships.",
      ...(pairs.length < 30 ? ["Fewer than 30 pairs; descriptive only."] : []),
    ],
    ...(input.includePairs && { pairs: pageOf(pairs, input) }),
  };
}
