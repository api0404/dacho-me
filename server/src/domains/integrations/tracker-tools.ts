import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { shift, today } from "../../shared/calendar.js";
import { activityCalendar, defaultActivityZone } from "../activity/model.js";
import {
  activityDiagnostics,
  activitySettings,
  readActivityDays,
} from "../activity/store.js";
import { boostcampStatus } from "../boostcamp/routes.js";
import { goalOverview } from "../goals/service.js";
import { nutritionDayComplete } from "../nutrition/data.js";
import { nutritionDays, readNutrition } from "../nutrition/queries.js";
import { trainingHistory } from "../training/mcp-tools.js";
import { bodyReport } from "../weight/mcp-tools.js";
import { readWeights } from "../weight/body.js";
import { dailyValues, DAY_MS } from "../weight/trend.js";
import type { Scope } from "./oauth.js";
import {
  dates,
  dateRange,
  day,
  localDays,
  readHints,
  security,
  type RunTool,
} from "./tool-contract.js";

const metrics = {
  calories: { scope: "nutrition:read", unit: "kcal" },
  protein: { scope: "nutrition:read", unit: "g" },
  carbs: { scope: "nutrition:read", unit: "g" },
  fat: { scope: "nutrition:read", unit: "g" },
  steps: { scope: "activity:read", unit: "steps" },
  weight: { scope: "body:read", unit: "kg" },
  training_sessions: { scope: "training:read", unit: "sessions" },
  training_sets: { scope: "training:read", unit: "sets" },
  training_minutes: { scope: "training:read", unit: "minutes" },
} as const satisfies Record<string, { scope: Scope; unit: string }>;
type Metric = keyof typeof metrics;
type Observation = { value: number; complete: boolean | null };
type Observations = Partial<Record<Metric, Map<string, Observation>>>;
const metricList = z
  .array(z.enum(Object.keys(metrics) as [Metric, ...Metric[]]))
  .min(1)
  .max(Object.keys(metrics).length);
const trackerScopes = [
  "nutrition:read",
  "body:read",
  "activity:read",
  "training:read",
  "goals:read",
] as const;
const seriesRead = {
  annotations: readHints,
  _meta: security(...trackerScopes.slice(0, 4)),
};
const average = (values: number[]) =>
  values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
const known = (value: number | null): value is number => value !== null;
const activityZone = async (user: string) =>
  (await activitySettings(user)).timezone ?? defaultActivityZone;
const errorText = (error: unknown) =>
  error instanceof HttpError
    ? error.message
    : "The source could not be loaded.";
const sessionMetrics = [
  "training_sessions",
  "training_sets",
  "training_minutes",
] as const;
const timezonesSchema = z.record(z.string(), z.string());
const coverageSchema = z.object({
  value: z.number().nullable(),
  average: z.number().nullable(),
  comparableAverage: z.number().nullable(),
  comparableDays: z.number().int(),
  observedDays: z.number().int(),
  expectedDays: z.number().int(),
  completeDays: z.number().int(),
  incompleteDays: z.number().int(),
  unknownCompletenessDays: z.number().int(),
});
const intervalSchema = z.object({ start: day, end: day });
const sourceFailures = z.record(z.string(), z.string());

async function observations(
  user: string,
  selected: Metric[],
  start: string,
  end: string,
) {
  const values: Observations = {};
  const failures: Record<string, string> = {};
  const tasks: Partial<Record<Scope, () => Promise<void>>> = {
    "nutrition:read": async () => {
      const days = await nutritionDays(user, start, end);
      for (const [metric, key] of [
        ["calories", "kcal"],
        ["protein", "protein"],
        ["carbs", "carbs"],
        ["fat", "fat"],
      ] as const) {
        values[metric] = new Map(
          days.flatMap((day) => {
            const value = day.totals[key];
            return value === null
              ? []
              : [
                  [
                    day.day,
                    { value, complete: nutritionDayComplete(day.completeness) },
                  ],
                ];
          }),
        );
      }
    },
    "body:read": async () => {
      const { measurements } = await readWeights(user, start, end);
      values.weight = new Map(
        dailyValues(measurements).map(({ x, kg }) => [
          new Date(x * DAY_MS).toISOString().slice(0, 10),
          { value: kg, complete: null },
        ]),
      );
    },
    "activity:read": async () => {
      const activity = await readActivityDays(user, start, end);
      values.steps = new Map(
        activity.map((day) => [
          day.day,
          {
            value: day.steps,
            complete: day.buckets.every((bucket) => bucket.complete),
          },
        ]),
      );
    },
    "training:read": async () => {
      const { sessions } = await trainingHistory(user);
      for (const metric of sessionMetrics) values[metric] = new Map();
      for (const session of sessions) {
        const date = session.day;
        if (!date || date < start || date > end) continue;
        for (const [metric, value] of [
          ["training_sessions", 1],
          ["training_sets", session.count],
          [
            "training_minutes",
            session.durationSeconds === null
              ? null
              : session.durationSeconds / 60,
          ],
        ] as const) {
          if (value === null) continue;
          const map = values[metric]!;
          map.set(date, {
            value: (map.get(date)?.value ?? 0) + value,
            complete: null,
          });
        }
      }
      for (const [date, count] of values.training_sessions!) {
        if (!values.training_minutes!.has(date)) continue;
        const timed = sessions.filter(
          (session) => session.day === date && session.durationSeconds !== null,
        ).length;
        if (timed < count.value)
          values.training_minutes!.get(date)!.complete = false;
      }
    },
  };
  await Promise.all(
    [...new Set(selected.map((metric) => metrics[metric].scope))].map(
      async (scope) => {
        try {
          await tasks[scope]!();
        } catch (error) {
          failures[scope] = errorText(error);
        }
      },
    ),
  );
  return { values, failures };
}

type Granularity = "day" | "week" | "month";
function buckets(start: string, end: string, granularity: Granularity) {
  const groups = new Map<string, string[]>();
  for (const day of localDays(start, end)) {
    const weekday = new Date(day + "T12:00Z").getUTCDay();
    const key =
      granularity === "week"
        ? shift(day, -((weekday + 6) % 7))
        : granularity === "month"
          ? day.slice(0, 7) + "-01"
          : day;
    const days = groups.get(key) ?? [];
    days.push(day);
    groups.set(key, days);
  }
  return [...groups].map(([period, days]) => ({ period, days }));
}

function coverage(metric: Metric, days: string[], observations: Observations) {
  const samples = days.map((day) => observations[metric]?.get(day));
  const values = samples.flatMap((record) => (record ? [record.value] : []));
  const usable = samples.flatMap((record) =>
    record && record.complete !== false ? [record.value] : [],
  );
  return {
    value: !values.length
      ? null
      : metric === "weight"
        ? average(values)
        : values.reduce((sum, value) => sum + value, 0),
    average: average(values),
    comparableAverage: average(usable),
    comparableDays: usable.length,
    observedDays: values.length,
    expectedDays: days.length,
    completeDays: samples.filter((record) => record?.complete === true).length,
    incompleteDays: samples.filter((record) => record?.complete === false)
      .length,
    unknownCompletenessDays: samples.filter(
      (record) => record?.complete === null,
    ).length,
  };
}

export function registerTrackerTools(
  server: McpServer,
  user: string,
  run: RunTool,
  permitted: (scope: Scope) => boolean,
  has: (scope: Scope) => boolean,
) {
  const checkMetrics = (selection: Metric[]) => {
    const disallowed = selection.filter(
      (metric) => !permitted(metrics[metric].scope),
    );
    if (disallowed.length)
      throw new HttpError(
        403,
        "Grant the required read scopes for: " + disallowed.join(", "),
      );
    return [...new Set(selection)];
  };
  const timezones = async () => ({
    ...(permitted("nutrition:read") && { nutrition: "Europe/Vienna" }),
    ...(permitted("body:read") && { body: "Europe/Vienna" }),
    ...(permitted("training:read") && { training: "Europe/Vienna" }),
    ...(permitted("activity:read") && { activity: await activityZone(user) }),
  });
  const errors = async (tasks: Record<string, () => Promise<unknown>>) =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(tasks).map(async ([name, task]) => {
          try {
            return [name, await task()];
          } catch (error) {
            return [name, { error: errorText(error) }];
          }
        }),
      ),
    );
  if (trackerScopes.slice(0, 4).some(has))
    server.registerTool(
      "get_timeseries",
      {
        ...seriesRead,
        description:
          "Align arbitrary requested nutrition, weight, step and training metrics on local calendar dates. Weeks start Monday. Weight uses daily medians and period means; other metrics sum observed days. Null indicates no observations. Rolling averages use preceding returned buckets excluding missing values.",
        inputSchema: {
          ...dateRange,
          metrics: metricList,
          granularity: z.enum(["day", "week", "month"]).default("day"),
          rollingWindow: z.number().int().min(2).max(90).optional(),
        },
        outputSchema: {
          ...intervalSchema.shape,
          granularity: z.enum(["day", "week", "month"]),
          timezones: timezonesSchema,
          failures: sourceFailures,
          series: z.array(
            z.object({
              metric: z.string(),
              unit: z.string(),
              points: z.array(
                coverageSchema.extend({
                  ...intervalSchema.shape,
                  period: day,
                  rollingAverage: z.number().nullable().optional(),
                  rollingSamples: z.number().int().optional(),
                }),
              ),
            }),
          ),
        },
      },
      (input) =>
        run(trackerScopes.slice(0, 4), async () => {
          const selected = checkMetrics(input.metrics),
            { start, end } = dates(input);
          const { values, failures } = await observations(
            user,
            selected,
            start,
            end,
          );
          const periods = buckets(start, end, input.granularity);
          return {
            start,
            end,
            granularity: input.granularity,
            timezones: await timezones(),
            failures,
            series: selected.map((metric) => {
              const points = periods.map(({ period, days }) => ({
                period,
                start: days[0],
                end: days.at(-1),
                ...coverage(metric, days, values),
              }));
              return {
                metric,
                unit: metrics[metric].unit,
                points: points.map((point, index) => {
                  if (!input.rollingWindow) return point;
                  const window = points
                    .slice(
                      Math.max(0, index + 1 - input.rollingWindow),
                      index + 1,
                    )
                    .map((point) => point.value)
                    .filter(known);
                  return {
                    ...point,
                    rollingAverage: average(window),
                    rollingSamples: window.length,
                  };
                }),
              };
            }),
          };
        }),
    );
  if (trackerScopes.slice(0, 4).some(has))
    server.registerTool(
      "compare_periods",
      {
        ...seriesRead,
        description:
          "Compare two inclusive date ranges using daily means. Nutrition includes complete and probably complete days with observed values, as in Nutrition History. Steps require complete days. Reports sample sizes, coverage, and change from the first period.",
        inputSchema: {
          metrics: metricList,
          baseline: intervalSchema,
          comparison: intervalSchema,
        },
        outputSchema: {
          baseline: intervalSchema,
          comparison: intervalSchema,
          timezones: timezonesSchema,
          failures: z.object({
            baseline: sourceFailures,
            comparison: sourceFailures,
          }),
          metrics: z.array(
            z.object({
              metric: z.string(),
              unit: z.string(),
              baseline: coverageSchema,
              comparison: coverageSchema,
              absoluteChange: z.number().nullable(),
              pairedOffsets: z.number().int(),
              pairedMeanChange: z.number().nullable(),
              relativeChangePercent: z.number().nullable(),
            }),
          ),
        },
      },
      (input) =>
        run(trackerScopes.slice(0, 4), async () => {
          const selected = checkMetrics(input.metrics),
            baseline = dates(input.baseline),
            comparison = dates(input.comparison);
          const first = localDays(baseline.start, baseline.end),
            second = localDays(comparison.start, comparison.end);
          const loaded = await Promise.all([
            observations(user, selected, baseline.start, baseline.end),
            observations(user, selected, comparison.start, comparison.end),
          ]);
          return {
            baseline,
            comparison,
            timezones: await timezones(),
            failures: {
              baseline: loaded[0].failures,
              comparison: loaded[1].failures,
            },
            metrics: selected.map((metric) => {
              const a = coverage(metric, first, loaded[0].values),
                b = coverage(metric, second, loaded[1].values);
              const comparable = first
                .slice(0, second.length)
                .flatMap((date, index) => {
                  const left = loaded[0].values[metric]?.get(date),
                    right = loaded[1].values[metric]?.get(second[index]);
                  return left &&
                    right &&
                    left.complete !== false &&
                    right.complete !== false
                    ? [right.value - left.value]
                    : [];
                });
              const absoluteChange =
                a.comparableAverage === null || b.comparableAverage === null
                  ? null
                  : b.comparableAverage - a.comparableAverage;
              return {
                metric,
                unit: metrics[metric].unit,
                baseline: a,
                comparison: b,
                absoluteChange,
                pairedOffsets: comparable.length,
                pairedMeanChange: average(comparable),
                relativeChangePercent:
                  absoluteChange === null || !a.comparableAverage
                    ? null
                    : (100 * absoluteChange) / Math.abs(a.comparableAverage),
              };
            }),
          };
        }),
    );
  if (has("activity:read"))
    server.registerTool(
      "get_movement",
      {
        description:
          "Read step observations, coverage, and optional hour buckets. Training markers are included with a separate training read grant. Local day bounds use the Activity timezone.",
        inputSchema: {
          ...dateRange,
          includeHours: z.boolean().default(false),
          includeTraining: z.boolean().default(true),
        },
        annotations: readHints,
        _meta: security("activity:read"),
      },
      (input) =>
        run("activity:read", async () => {
          const timezone = await activityZone(user);
          const { start, end } = dates(
            input,
            14,
            activityCalendar(timezone).dayAt(Date.now()),
          );
          if (input.includeHours && end > shift(start, 30))
            throw new HttpError(
              400,
              "Hour buckets are available for up to 31 days per call.",
            );
          const records = new Map(
            (await readActivityDays(user, start, end)).map((day) => [
              day.day,
              day,
            ]),
          );
          const training =
            input.includeTraining && permitted("training:read")
              ? await trainingHistory(user).catch((error) => ({
                  error: errorText(error),
                  sessions: [],
                }))
              : null;
          const days = localDays(start, end).map((day) => {
            const record = records.get(day);
            return {
              day,
              steps: record?.steps ?? null,
              complete: record
                ? record.buckets.every((bucket) => bucket.complete)
                : null,
              capturedAt: record?.capturedAt ?? null,
              ...(input.includeHours && { hours: record?.buckets ?? [] }),
              ...(training && {
                trainingSessions: training.sessions
                  .filter((session) => {
                    const stamp = session.startedAt ?? session.completedAt;
                    return stamp
                      ? activityCalendar(timezone).dayAt(Date.parse(stamp)) ===
                          day
                      : session.day === day;
                  })
                  .map(({ id, title, startedAt }) => ({
                    id,
                    title,
                    startedAt,
                  })),
              }),
            };
          });
          return {
            start,
            end,
            timezone,
            days,
            observedDays: records.size,
            completeDays: days.filter((day) => day.complete).length,
            averageSteps: average(days.map((day) => day.steps).filter(known)),
            averageCompleteSteps: average(
              days
                .filter((day) => day.complete)
                .map((day) => day.steps)
                .filter(known),
            ),
            ...(training &&
              "error" in training && { trainingError: training.error }),
          };
        }),
    );
  server.registerTool(
    "get_daily_brief",
    {
      description:
        "Summarize the selected day across trackers granted to this connection, including nutrition targets, weight trend, movement coverage, recorded workouts and active goals.",
      inputSchema: { day: day.optional() },
      annotations: readHints,
      _meta: security(...trackerScopes),
    },
    (input) =>
      run([...trackerScopes], async () => {
        const day = input.day ?? today();
        const tasks: Record<string, () => Promise<unknown>> = {};
        if (permitted("nutrition:read"))
          tasks.nutrition = async () => {
            return readNutrition(user, day, day, {
              includeEntries: false,
              includeFrequent: false,
              entryLimit: 1,
              entryOffset: 0,
            });
          };
        if (permitted("body:read"))
          tasks.body = async () => {
            const report = await bodyReport(user, {
              end: day,
              includeRaw: false,
              limit: 1,
              offset: 0,
            });
            return {
              targetKg: report.weightTargetKg,
              latestWeight: report.dailyWeight.at(-1) ?? null,
              trend: report.trendAtEnd,
            };
          };
        if (permitted("activity:read"))
          tasks.activity = async () => {
            const activityDay =
              input.day ??
              activityCalendar(await activityZone(user)).dayAt(Date.now());
            const row = (
              await readActivityDays(user, activityDay, activityDay)
            )[0];
            return {
              day: activityDay,
              steps: row?.steps ?? null,
              complete: row
                ? row.buckets.every((bucket) => bucket.complete)
                : null,
            };
          };
        if (permitted("training:read"))
          tasks.training = async () => {
            const { sessions } = await trainingHistory(user);
            return sessions
              .filter((session) => session.day === day)
              .map(({ id, title, split, count, durationSeconds }) => ({
                id,
                title,
                split,
                count,
                durationSeconds,
              }));
          };
        if (permitted("goals:read"))
          tasks.goals = async () => {
            const result = await goalOverview(user);
            return {
              active: result.goals
                .filter((goal) => !goal.achievedAt)
                .map(({ id, name, deadline, status, progress }) => ({
                  id,
                  name,
                  deadline,
                  status,
                  progress,
                })),
              errors: result.errors,
            };
          };
        return { day, timezones: await timezones(), ...(await errors(tasks)) };
      }),
  );
  server.registerTool(
    "get_tracker_status",
    {
      description:
        "Report available source configuration, latest observations, sync diagnostics and running imports for trackers authorized by this connection.",
      inputSchema: {
        day: day
          .optional()
          .describe(
            "Day to diagnose for Activity; defaults to yesterday in its timezone.",
          ),
      },
      annotations: readHints,
      _meta: security(...trackerScopes),
    },
    (input) =>
      run([...trackerScopes], async () => {
        const tasks: Record<string, () => Promise<unknown>> = {};
        if (permitted("training:read"))
          tasks.training = async () => boostcampStatus(user);
        if (permitted("activity:read"))
          tasks.activity = async () => {
            const diagnostic = await activityDiagnostics(user);
            const timezone = await activityZone(user);
            const localToday = activityCalendar(timezone).dayAt(Date.now());
            const day = input.day ?? shift(localToday, -1);
            const [recent, requested] = await Promise.allSettled([
              readActivityDays(user, shift(localToday, -29), localToday),
              readActivityDays(user, day, day),
            ]);
            const latest =
              recent?.status === "fulfilled" ? recent.value.at(-1) : null;
            const record =
              requested?.status === "fulfilled" ? requested.value[0] : null;
            return {
              configured: true,
              timezone,
              ...diagnostic,
              latestInLast30: latest
                ? { day: latest.day, capturedAt: latest.capturedAt }
                : null,
              requestedDay: {
                day,
                steps: record?.steps ?? null,
                complete: record
                  ? record.buckets.every((bucket) => bucket.complete)
                  : null,
                ...(requested?.status === "rejected" && {
                  error: errorText(requested.reason),
                }),
              },
            };
          };
        if (permitted("body:read"))
          tasks.body = async () => {
            const { measurements } = await readWeights(user);
            const latest = measurements.at(-1);
            return {
              configured: true,
              latest: latest
                ? {
                    id: latest.id,
                    measuredAt: latest.stamp,
                    recordedAt: latest.recordedAt,
                  }
                : null,
            };
          };
        if (permitted("nutrition:read"))
          tasks.nutrition = async () => {
            const days = await nutritionDays(
              user,
              shift(today(), -29),
              today(),
            );
            return {
              configured: true,
              latestDayInLast30: days.find((day) => day.count)?.day ?? null,
            };
          };
        if (permitted("goals:read"))
          tasks.goals = async () => {
            const result = await goalOverview(user);
            return {
              configured: result.types.length > 0,
              errors: result.errors,
            };
          };
        return { timezones: await timezones(), ...(await errors(tasks)) };
      }),
  );
}
