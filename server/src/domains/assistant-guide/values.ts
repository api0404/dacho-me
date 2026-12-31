import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import { shiftDay } from "../../shared/calendar.js";
import { sleepObservations } from "../activity/sleep-store.js";
import { observations, type Metric } from "../analytics/daily.js";
import type { Goal } from "../goals/model.js";
import { goalOverview } from "../goals/service.js";
import type { Scope } from "../integrations/scopes.js";
import { readGoals } from "../nutrition/data.js";
import { trainingHistory } from "../training/mcp-tools.js";
import { readWeights } from "../weight/body.js";
import { dailyValues, DAY_MS } from "../weight/trend.js";

interface Context {
  user: string;
  today: string;
  timezone: string;
}
interface LiveValue {
  label: string;
  /** Read permission the connection needs before the value is filled in. */
  scope?: Scope;
  /** Null when nothing is recorded, which is different from zero. */
  read: (context: Context) => Promise<string | null>;
}

const WEEK = 7;
const number = (value: number, digits = 0) =>
  value.toLocaleString("en-US", { maximumFractionDigits: digits });
const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Average of the last seven finished days; days known to be incomplete don't count. */
const weekly =
  (metric: Metric, unit: string): LiveValue["read"] =>
  async ({ user, today }) => {
    const { values, failures } = await observations(
      user,
      [metric],
      shiftDay(today, -WEEK),
      shiftDay(today, -1),
    );
    const failure = Object.values(failures)[0];
    if (failure) throw new Error(failure);
    const days = [...(values[metric]?.values() ?? [])].filter(
      (day) => day.complete !== false,
    );
    return days.length
      ? `${number(mean(days.map((day) => day.value)))} ${unit} a day (${days.length} of ${WEEK} days)`
      : null;
  };

async function weights(user: string, start: string, today: string) {
  const { measurements } = await readWeights(user, start, today);
  return dailyValues(measurements).map(({ x, kg }) => ({
    day: new Date(x * DAY_MS).toISOString().slice(0, 10),
    kg,
  }));
}

function goalTarget(goal: Goal) {
  if (goal.type === "body_weight")
    return `${number(goal.target, 2)}${goal.targetMax ? "–" + number(goal.targetMax, 2) : ""} kg`;
  const load =
    goal.type === "weight_reps" || goal.target > 0
      ? number(goal.target, 2) + " kg × "
      : "";
  return `${load}${goal.reps}${goal.sets > 1 ? ` × ${goal.sets} sets` : ""}`;
}

export const liveValues = {
  today: {
    label: "Today’s date",
    read: async ({ today }) =>
      new Date(today + "T12:00Z").toLocaleDateString("en-US", {
        weekday: "long",
        timeZone: "UTC",
      }) +
      " " +
      today,
  },
  timezone: { label: "Time zone", read: async ({ timezone }) => timezone },
  weight: {
    label: "Latest weight",
    scope: "body:read",
    read: async ({ user, today }) => {
      const latest = (await weights(user, shiftDay(today, -365), today)).at(-1);
      return latest ? `${number(latest.kg, 2)} kg (${latest.day})` : null;
    },
  },
  "weight.week": {
    label: "Weight, 7-day average",
    scope: "body:read",
    read: async ({ user, today }) => {
      const days = await weights(user, shiftDay(today, 1 - WEEK), today);
      return days.length
        ? `${number(mean(days.map((day) => day.kg)), 1)} kg (${days.length} of ${WEEK} days)`
        : null;
    },
  },
  targets: {
    label: "Daily nutrition targets",
    scope: "nutrition:read",
    read: async ({ user }) => {
      const { kcal, protein, carbs, fat } = await readGoals(user);
      return `${number(kcal)} kcal, ${number(protein, 1)} g protein, ${number(carbs, 1)} g carbs, ${number(fat, 1)} g fat`;
    },
  },
  "calories.week": {
    label: "Calories, 7-day average",
    scope: "nutrition:read",
    read: weekly("calories", "kcal"),
  },
  "protein.week": {
    label: "Protein, 7-day average",
    scope: "nutrition:read",
    read: weekly("protein", "g"),
  },
  "steps.week": {
    label: "Steps, 7-day average",
    scope: "activity:read",
    read: weekly("steps", "steps"),
  },
  "sleep.week": {
    label: "Sleep, 7-day average",
    scope: "activity:read",
    read: async ({ user, today }) => {
      const nights = await sleepObservations(
        user,
        "sleep.duration",
        shiftDay(today, 1 - WEEK),
        today,
      );
      if (!nights.length) return null;
      const minutes = Math.round(mean(nights.map((night) => night.value)) * 60);
      return `${Math.floor(minutes / 60)}h ${minutes % 60}m a night (${nights.length} of ${WEEK} confirmed nights)`;
    },
  },
  "workout.last": {
    label: "Last workout",
    scope: "training:read",
    read: async ({ user, today }) => {
      const { sessions } = await trainingHistory(user, {
        start: shiftDay(today, -365),
        end: today,
      });
      const last = sessions
        .filter((session) => session.day)
        .sort((a, b) => a.day!.localeCompare(b.day!))
        .at(-1);
      return last
        ? `${last.split || last.title || "Workout"} (${last.day})`
        : null;
    },
  },
  goals: {
    label: "Open goals",
    scope: "goals:read",
    read: async ({ user }) => {
      const { goals, errors } = await goalOverview(user);
      const open = goals.filter(
        (goal) => !["achieved", "invalid"].includes(goal.status),
      );
      if (!open.length && errors.length) throw new Error(errors[0]);
      return open.length
        ? open
            .map(
              (goal) =>
                `${goal.name}: ${goalTarget(goal)} by ${goal.deadline}` +
                (goal.current ? `, now ${goal.current.label}` : ""),
            )
            .join("; ")
        : null;
    },
  },
} satisfies Record<string, LiveValue>;

export type LiveValueName = keyof typeof liveValues;
export const isLiveValue = (name: string): name is LiveValueName =>
  Object.hasOwn(liveValues, name);

export type ReadValue =
  | { state: "ready"; text: string }
  | { state: "empty" | "failed" | "not_shared" };

// Exercise and plan names come from imports, so a value stays one short line
// and cannot pass for a paragraph of the guide.
const singleLine = (text: string) => {
  const line = text.replace(/[\p{C}\p{Z}\s]+/gu, " ").trim();
  return line.length > 600 ? line.slice(0, 599) + "…" : line;
};

export async function readLiveValues(
  user: string,
  names: Iterable<LiveValueName>,
  has: (scope: Scope) => boolean,
) {
  const context = {
    user,
    timezone: await accountTimezone(user),
    today: await accountToday(user),
  };
  return new Map(
    await Promise.all(
      [...new Set(names)].map(
        async (name): Promise<[LiveValueName, ReadValue]> => {
          const value: LiveValue = liveValues[name];
          if (value.scope && !has(value.scope))
            return [name, { state: "not_shared" }];
          try {
            const text = await value.read(context);
            return [
              name,
              text === null
                ? { state: "empty" }
                : { state: "ready", text: singleLine(text) },
            ];
          } catch (error) {
            console.error("Assistant guide value failed", name, error);
            return [name, { state: "failed" }];
          }
        },
      ),
    ),
  );
}
