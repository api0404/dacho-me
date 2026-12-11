import { HttpError } from "../../shared/errors.js";
import { readActivityDays } from "../activity/store.js";
import { nutritionDayComplete } from "../nutrition/data.js";
import { nutritionDays } from "../nutrition/queries.js";
import { trainingHistory } from "../training/mcp-tools.js";
import { readWeights } from "../weight/body.js";
import { dailyValues, DAY_MS } from "../weight/trend.js";
import type { Scope } from "../integrations/oauth.js";

export const metrics = {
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
export type Metric = keyof typeof metrics;
export type Observation = { value: number; complete: boolean | null };
export type Observations = Partial<Record<Metric, Map<string, Observation>>>;

const errorText = (error: unknown) =>
  error instanceof HttpError
    ? error.message
    : "The source could not be loaded.";
const sessionMetrics = [
  "training_sessions",
  "training_sets",
  "training_minutes",
] as const;

export async function observations(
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
      const { sessions } = await trainingHistory(user, { start, end });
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

