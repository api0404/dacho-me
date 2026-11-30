import { dayNumber, dailyValues, fitWeightTrend, projectTarget, type Measurement } from "../weight/model";
import { sessionDay, type Analytics, type Session } from "../training/model";
const DAY = 86400000;
export const dateAt = (day: string, offset: number) => new Date(Date.parse(day + "T12:00:00Z") + offset * DAY).toISOString().slice(0, 10);
export function weightOverview(measurements: Measurement[], day: string, target?: number) {
  const recorded = measurements.filter(item => item.day <= day);
  const points = dailyValues(recorded);
  const latest = [...recorded].sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.recordedAt.localeCompare(b.recordedAt)).at(-1);
  const recent = points.slice(-14);
  const low = Math.min(...recent.map(point => point.kg)), high = Math.max(...recent.map(point => point.kg));
  const sparkline = recent.length > 1 ? recent.map((point, i) => `${4 + i / (recent.length - 1) * 212},${52 - (point.kg - low) / Math.max(high - low, .2) * 42}`).join(" ") : "";
  const trend = fitWeightTrend(points, dayNumber(day));
  const projected = trend && target != null ? projectTarget(trend, dayNumber(day), target) : null;
  return { latest, sparkline, projectedDay: typeof projected === "number" ? new Date(projected * DAY).toISOString().slice(0, 10) : null };
}
const weekdays = ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"];
const english = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const weekday = (value: string) => Math.max(weekdays.indexOf(value.toLowerCase()), english.indexOf(value.toLowerCase()));
export function trainingOverview(data: Analytics, day: string) {
  const rank = (new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7;
  const days = data.program.days;
  const scheduled = !data.planError && days.length > 0 && days.every(item => weekday(item.weekday) >= 0);
  const planned = scheduled ? days.filter(item => weekday(item.weekday) === rank) : [];
  const logged = data.sessions.filter(session => sessionDay(session) === day);
  let next: { name: string; day: string } | undefined;
  if (scheduled) for (let offset = 1; offset <= 7; offset++) {
    const item = days.find(item => weekday(item.weekday) === (rank + offset) % 7);
    if (item) { next = { name: item.name, day: dateAt(day, offset) }; break; }
  }
  const recorded = new Set(data.sessions.map(session => sessionDay(session)));
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = dateAt(day, index - rank);
    return { day: date, logged: recorded.has(date), future: date > day };
  });
  return { logged, planned, next, week, rest: scheduled && !planned.length && !logged.length && !data.logError };
}
export function recordedDuration(sessions: Session[]) {
  return sessions.length && sessions.every(item => item.durationSeconds != null) ? sessions.reduce((sum, item) => sum + item.durationSeconds!, 0) : null;
}
