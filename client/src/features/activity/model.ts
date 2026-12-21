import { formatDate } from "../../shared/format";
import type { Session } from "../training/model";

export interface ActivityBucket {
  start: string;
  end: string;
  steps: number | null;
  complete: boolean;
}
export interface ActivityDay {
  day: string;
  steps: number;
  capturedAt: string;
  buckets: ActivityBucket[];
}
export interface ActivityHistory {
  timezone: string;
  from: string;
  to: string;
  days: ActivityDay[];
}

const DAY = 86_400_000;
const dayStamp = (day: string) => Date.parse(day + "T00:00:00Z");
export const dayLabel = formatDate;
export const extendedNumber = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
});
export const completeDay = (day: ActivityDay) =>
  day.buckets.length > 0 &&
  day.buckets.every((bucket) => bucket.complete && bucket.steps != null);
export const observedHours = (day: ActivityDay) =>
  day.buckets.filter((bucket) => bucket.steps !== null).length;
export const completeHours = (day: ActivityDay) =>
  day.buckets.filter((bucket) => bucket.complete).length;
export const average = (days: ActivityDay[]) =>
  days.length
    ? days.reduce((total, day) => total + day.steps, 0) / days.length
    : null;

export function daysInRange(from: string, to: string) {
  const result = [];
  for (let stamp = dayStamp(to); stamp >= dayStamp(from); stamp -= DAY)
    result.push(new Date(stamp).toISOString().slice(0, 10));
  return result;
}

export function bucketLabels(timezone: string, buckets: ActivityBucket[]) {
  const hour = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  });
  const offset = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    timeZoneName: "shortOffset",
    timeZone: timezone,
  });
  const labels = buckets.map((bucket) => hour.format(Date.parse(bucket.start)));
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return labels.map((label, index) =>
    counts.get(label)! > 1
      ? label +
        " " +
        offset
          .formatToParts(Date.parse(buckets[index].start))
          .find((part) => part.type === "timeZoneName")?.value
      : label,
  );
}

export function stepState(bucket: ActivityBucket) {
  if (bucket.steps === null) return "No observation";
  return (
    extendedNumber.format(bucket.steps) +
    " steps" +
    (bucket.complete ? "" : " · partial hour")
  );
}

export function heatmap(days: ActivityDay[], timezone: string) {
  const hourAt = new Intl.DateTimeFormat("en", {
    hour: "numeric",
    hourCycle: "h23",
    timeZone: timezone,
  });
  const cells = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ total: 0, count: 0 })),
  );
  for (const day of days) {
    const index = (new Date(dayStamp(day.day)).getUTCDay() + 6) % 7;
    for (const bucket of day.buckets) {
      if (!bucket.complete || bucket.steps === null) continue;
      const cell =
        cells[index][Number(hourAt.format(Date.parse(bucket.start)))];
      cell.total += bucket.steps;
      cell.count++;
    }
  }
  return cells.map((row) =>
    row.map((cell) => ({
      count: cell.count,
      average: cell.count ? cell.total / cell.count : null,
    })),
  );
}

export function trainingDays(sessions: Session[], timezone: string) {
  const calendar = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return new Set(
    sessions.flatMap((session) => {
      const stamp = Date.parse(session.startedAt ?? session.completedAt ?? "");
      return Number.isFinite(stamp)
        ? [calendar.format(stamp)]
        : session.day
          ? [session.day]
          : [];
    }),
  );
}

export function workoutMarkers(sessions: Session[], bucket: ActivityBucket) {
  const start = Date.parse(bucket.start),
    end = Date.parse(bucket.end);
  return sessions.flatMap((session) => {
    const started = Date.parse(session.startedAt ?? ""),
      completed = Date.parse(session.completedAt ?? "");
    if (
      Number.isFinite(started) &&
      Number.isFinite(completed) &&
      started < completed
    ) {
      if (started >= end || completed <= start) return [];
      return [
        {
          session,
          point: false,
          from: (Math.max(started, start) - start) / (end - start),
          to: (Math.min(completed, end) - start) / (end - start),
        },
      ];
    }
    const event = Number.isFinite(started) ? started : completed;
    if (event < start || event >= end || !Number.isFinite(event)) return [];
    const fraction = (event - start) / (end - start);
    return [{ session, point: true, from: fraction, to: fraction }];
  });
}
export function workoutsInHour(sessions: Session[], bucket: ActivityBucket) {
  return workoutMarkers(sessions, bucket).map(
    ({ session, point }) =>
      (session.split ?? session.title ?? "Workout") +
      (point ? (session.startedAt ? " started" : " completed") : ""),
  );
}

/** Calendar-period averages use complete days only. Missing dates are never zero. */
export function stepPeriods(
  history: ActivityHistory,
  period: "weekly" | "monthly",
) {
  const key = (day: string) => {
    if (period === "monthly") return day.slice(0, 7);
    const stamp = dayStamp(day);
    return new Date(stamp - ((new Date(stamp).getUTCDay() + 6) % 7) * DAY)
      .toISOString()
      .slice(0, 10);
  };
  const groups = new Map<string, ActivityDay[]>();
  for (const date of daysInRange(history.from, history.to))
    groups.set(key(date), []);
  for (const day of history.days)
    if (day.day < history.to && completeDay(day))
      groups.get(key(day.day))?.push(day);
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([start, days]) => ({
      start,
      average: average(days),
      count: days.length,
    }));
}
/** Seven calendar days strictly before the anchor; missing or partial days stay null. */
export function previousStepWindow(days: ActivityDay[], anchor: string) {
  const dates = Array.from({ length: 7 }, (_, index) =>
    new Date(dayStamp(anchor) - (7 - index) * DAY).toISOString().slice(0, 10),
  );
  const byDay = new Map(days.filter(completeDay).map((day) => [day.day, day]));
  const completed = dates.flatMap((date) => {
    const day = byDay.get(date);
    return day ? [day] : [];
  });
  return {
    dates,
    values: dates.map((date) => byDay.get(date)?.steps ?? null),
    count: completed.length,
    average: average(completed),
  };
}
export function recentStepAverage(history: ActivityHistory) {
  return previousStepWindow(history.days, history.to).average;
}
