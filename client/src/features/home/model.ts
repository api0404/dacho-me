import { completeDay, type ActivityDay } from "../activity/model";
import { isCompleted, type Summary } from "../nutrition/types";
import {
  dayNumber,
  dailyValues,
  fitWeightTrend,
  projectTarget,
  summary,
  type Measurement,
} from "../weight/model";
import { sessionDay, type Analytics, type Session } from "../training/model";
const DAY = 86400000;
export const dateAt = (day: string, offset: number) =>
  new Date(Date.parse(day + "T12:00:00Z") + offset * DAY)
    .toISOString()
    .slice(0, 10);

/** Discovery excludes today; use the server's elapsed-day range for today's dashboard. */
export function homeDiscoveryRange(
  day: string,
  currentDay: string,
): { lastDays: number } | { start: string; end: string } {
  return day >= currentDay
    ? { lastDays: 60 }
    : { start: dateAt(day, -59), end: day };
}
/** Discovery also returns associations it could not rank. Those have no score. */
export const rankedInsight = <T extends { score: number | null }>(
  result: { insights: readonly T[] } | undefined,
): T | undefined => result?.insights.find((insight) => insight.score !== null);
export function recentWeightChange(
  points: { x: number; kg: number }[],
  end: number,
) {
  const average = (items: { kg: number }[]) =>
    items.reduce((sum, p) => sum + p.kg, 0) / items.length;
  const current = points.filter((p) => p.x > end - 7 && p.x <= end),
    previous = points.filter((p) => p.x > end - 14 && p.x <= end - 7);
  return current.length >= 3 && previous.length >= 3
    ? average(current) - average(previous)
    : null;
}
export function weightOverview(
  measurements: Measurement[],
  day: string,
  target?: number | null,
) {
  const recorded = measurements.filter((item) => item.day <= day);
  const points = dailyValues(recorded);
  const latest = [...recorded]
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        a.time.localeCompare(b.time) ||
        a.recordedAt.localeCompare(b.recordedAt),
    )
    .at(-1);
  const end = dayNumber(day);
  const mean = (items: { kg: number }[]) =>
    items.reduce((sum, item) => sum + item.kg, 0) / items.length;
  // Measured days of the last five weeks, each with the average of its last 7 days.
  const series = points
    .filter((point) => point.x > end - 35)
    .map((point) => ({
      day: new Date(point.x * DAY).toISOString().slice(0, 10),
      kg: point.kg,
      average: mean(
        points.filter((item) => item.x > point.x - 7 && item.x <= point.x),
      ),
    }));
  const trend = fitWeightTrend(points, end);
  const projected =
    trend && target != null
      ? projectTarget(trend, dayNumber(day), target)
      : null;
  const average = summary(points, dayNumber(day)).average;
  const averageDays = points.filter(
    (point) => point.x >= dayNumber(day) - 6 && point.x <= dayNumber(day),
  ).length;
  return {
    latest,
    series,
    weeklyRate: trend?.weeklyRate ?? recentWeightChange(points, end),
    average,
    /** A week with fewer than three measured days has no average. */
    current: average ?? latest?.kg,
    averageDays,
    gap: average != null && target != null ? target - average : null,
    projectedDay:
      typeof projected === "number"
        ? new Date(projected * DAY).toISOString().slice(0, 10)
        : null,
  };
}
const weekdays = [
  "montag",
  "dienstag",
  "mittwoch",
  "donnerstag",
  "freitag",
  "samstag",
  "sonntag",
];
const english = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const weekday = (value: string) =>
  Math.max(
    weekdays.indexOf(value.toLowerCase()),
    english.indexOf(value.toLowerCase()),
  );
export function trainingOverview(data: Analytics, day: string) {
  const rank = (new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7;
  const days = data.program.days;
  const scheduled =
    days.length > 0 && days.every((item) => weekday(item.weekday) >= 0);
  const planned = scheduled
    ? days.filter((item) => weekday(item.weekday) === rank)
    : [];
  const logged = data.sessions.filter((session) => sessionDay(session) === day);
  let next: { name: string; day: string } | undefined;
  if (scheduled)
    for (let offset = 1; offset <= 7; offset++) {
      const item = days.find(
        (item) => weekday(item.weekday) === (rank + offset) % 7,
      );
      if (item) {
        next = { name: item.name, day: dateAt(day, offset) };
        break;
      }
    }
  const recorded = new Set(data.sessions.map((session) => sessionDay(session)));
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = dateAt(day, index - rank);
    return { day: date, logged: recorded.has(date), future: date > day };
  });
  return {
    scheduled,
    logged,
    planned,
    next,
    week,
    rest: scheduled && !planned.length && !logged.length,
  };
}
export function recordedDuration(sessions: Session[]) {
  return sessions.length &&
    sessions.every((item) => item.durationSeconds != null)
    ? sessions.reduce((sum, item) => sum + item.durationSeconds!, 0)
    : null;
}

export function weeklyOverview(
  day: string,
  nutrition: Summary[],
  activity: ActivityDay[],
  measurements: Measurement[],
  sessions?: Session[],
  weeks = 12,
) {
  const monday = dateAt(
    day,
    -(new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7,
  );
  const weights = dailyValues(measurements);
  const mean = (values: number[]) =>
    values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  return Array.from({ length: weeks + 1 }, (_, index) => {
    const start = dateAt(monday, -7 * (index + 1)),
      end = dateAt(start, 6);
    const inside = (value: string | null) =>
      value != null && value >= start && value <= end;
    const food = nutrition.filter(
      (item) =>
        inside(item.day) &&
        item.count > 0 &&
        isCompleted(item) &&
        item.totals.kcal != null,
    );
    const steps = activity.filter(
      (item) => inside(item.day) && completeDay(item),
    );
    const weight = weights.filter(
      (item) => item.x >= dayNumber(start) && item.x <= dayNumber(end),
    );
    const workouts = sessions?.filter((item) => inside(sessionDay(item)));
    const thursday = new Date(dateAt(start, 3) + "T12:00:00Z");
    const year = thursday.getUTCFullYear();
    const week = Math.ceil(
      ((thursday.getTime() - Date.UTC(year, 0, 1, 12)) / DAY + 1) / 7,
    );
    return {
      start,
      end,
      year,
      week,
      kcal: mean(food.map((item) => item.totals.kcal!)),
      steps: mean(steps.map((item) => item.steps)),
      kg: mean(weight.map((item) => item.kg)),
      seconds: workouts
        ? workouts.length
          ? recordedDuration(workouts)
          : 0
        : null,
      foodDays: food.length,
      stepDays: steps.length,
      weightDays: weight.length,
      workouts: workouts?.length ?? null,
    };
  });
}

export function movementForDay(days: ActivityDay[], selected: string) {
  const observed = days.filter((day) =>
    day.buckets.some((bucket) => bucket.steps != null),
  );
  const exact = observed.find((day) => day.day === selected);
  const latest = observed
    .filter((day) => day.day <= selected)
    .sort((a, b) => a.day.localeCompare(b.day))
    .at(-1);
  return { day: exact ?? latest, historical: !exact && !!latest };
}
