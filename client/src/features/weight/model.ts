import { formatWeight } from "../../shared/format.ts";
import {
  DAY_MS,
  dayNumber,
  weeklyRates,
  type Point,
} from "../../../../server/src/domains/weight/trend.ts";
export {
  dailyValues,
  rollingTrend,
  summary,
  dayNumber,
  DAY_MS,
} from "../../../../server/src/domains/weight/trend.ts";
export interface Measurement {
  id: string;
  day: string;
  stamp: string;
  time: string;
  kg: number;
  source: string;
  revision: string;
  recordedAt: string;
  notes?: string;
}
export type WeightGoalDirection = "gain" | "loss" | "maintain" | "unknown";
export interface WeightGoal {
  id: string;
  name: string;
  target: number;
  targetMax: number | null;
  deadline: string;
  milestone: string | null;
  achievedAt: string | null;
  direction?: WeightGoalDirection;
}
export interface WeightSettings {
  activeGoal?: WeightGoal | null;
  goalsManaged?: boolean;
  direction?: WeightGoalDirection;
  target: number | null;
}

const order = (a: Measurement, b: Measurement) =>
  a.day.localeCompare(b.day) ||
  a.time.localeCompare(b.time) ||
  a.recordedAt.localeCompare(b.recordedAt);
export const byDate = (measurements: Measurement[]) =>
  [...measurements].sort(order);
export const kgText = formatWeight;
/** The server fills in the current time for new entries of today. */
export const timeLabel = (day: string, today: string) =>
  day === today ? "Time (or now)" : "Time (optional)";

const median = (numbers: number[]) => {
  const values = [...numbers].sort((a, b) => a - b);
  const center = Math.floor(values.length / 2);
  return values.length % 2
    ? values[center]
    : (values[center - 1] + values[center]) / 2;
};
export type { Point };

export const projectionHorizons = [30, 60, 90] as const;
export type ProjectionHorizon = (typeof projectionHorizons)[number];
const MAX_TARGET_DAYS = 365;
interface WeightTrend {
  lastDay: number;
  weeklyRate: number;
  weightAt: (day: number) => number;
}

export function fitWeightTrend(
  days: Point[],
  today: number,
): WeightTrend | null {
  const recent = days.filter(
    (point) => point.x >= today - 34 && point.x <= today,
  );
  const last = recent.at(-1);
  if (
    !last ||
    recent.length < 7 ||
    last.x - recent[0].x < 21 ||
    today - last.x > 4
  )
    return null;
  if (
    recent.some(
      (point, index) => index > 0 && point.x - recent[index - 1].x > 8,
    )
  )
    return null;

  // Median pairwise slope and a median intercept limit the effect of isolated outliers.
  const weekly = median(weeklyRates(recent));
  if (!Number.isFinite(weekly) || Math.abs(weekly) < 0.1) return null;
  const perDay = weekly / 7;
  const fitted = median(
    recent.map((point) => point.kg - perDay * (point.x - last.x)),
  );
  const residuals = recent
    .map((point) => Math.abs(point.kg - fitted - perDay * (point.x - last.x)))
    .sort((a, b) => a - b);
  const fittedChange = Math.abs(perDay * (last.x - recent[0].x));
  const tolerance = Math.min(0.85, Math.max(0.35, fittedChange / 2));
  if (residuals[Math.floor((residuals.length - 1) * 0.8)] > tolerance)
    return null;

  return {
    lastDay: last.x,
    weeklyRate: weekly,
    weightAt: (day) => fitted + perDay * (day - last.x),
  };
}

export function projectWeight(
  trend: WeightTrend,
  today: number,
  horizon: ProjectionHorizon,
): [Point, Point] | null {
  const finish = today + horizon;
  const projected = trend.weightAt(finish);
  if (projected <= 0 || projected > 1000) return null;
  return [
    { x: trend.lastDay + 0.5, kg: trend.weightAt(trend.lastDay) },
    { x: finish + 0.5, kg: projected },
  ];
}

export function projectTarget(
  trend: WeightTrend,
  today: number,
  target: number,
): number | "away" | "beyond" {
  const daysToTarget =
    ((target - trend.weightAt(today)) * 7) / trend.weeklyRate;
  if (daysToTarget <= 0) return "away";
  if (daysToTarget > MAX_TARGET_DAYS) return "beyond";
  return Math.round(today + daysToTarget);
}

export function measurementX(value: Measurement) {
  const [hour, minute] = value.time.split(":").map(Number);
  return (
    dayNumber(value.day) + (value.time ? (hour * 60 + minute) / 1440 : 0.5)
  );
}
export const ranges = ["7D", "30D", "90D", "1Y", "All"] as const;
export type Range = (typeof ranges)[number];
export function startOfRange(
  range: Range,
  lastDay: string,
  firstMeasurement?: string,
) {
  const end = dayNumber(lastDay);
  if (range === "All")
    return Math.min(
      end - 6,
      firstMeasurement ? dayNumber(firstMeasurement) : end - 29,
    );
  if (range === "1Y") {
    const start = new Date(end * DAY_MS);
    start.setUTCFullYear(start.getUTCFullYear() - 1);
    return start.getTime() / DAY_MS + 1;
  }
  return end - parseInt(range, 10) + 1;
}

export function weightTargetGap(
  value: number | null | undefined,
  target: number | null | undefined,
  maximum?: number | null,
  direction?: WeightGoalDirection,
) {
  if (value == null || target == null) return null;
  if (maximum != null && value >= target && value <= maximum) return 0;
  if (
    maximum == null &&
    ((direction === "gain" && value >= target) ||
      (direction === "loss" && value <= target))
  )
    return 0;
  return (maximum != null && value > maximum ? maximum : target) - value;
}
export function weightGoalLabel(direction?: WeightGoalDirection) {
  return direction === "gain"
    ? "Weight gain"
    : direction === "loss"
      ? "Weight loss"
      : direction === "maintain"
        ? "Maintenance"
        : null;
}
export function weightGoalBoundary(
  value: number,
  target: number,
  maximum?: number | null,
) {
  return maximum != null && value > maximum ? maximum : target;
}
