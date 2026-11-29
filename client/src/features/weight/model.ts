export interface Measurement {
  id: string;
  day: string;
  stamp: string;
  time: string;
  kg: number;
  source: string;
  revision: string;
  recordedAt: string;
}
export interface WeightSettings { source: string | null; target: number; connected: boolean }

export const DAY_MS = 86_400_000;
export const dayNumber = (day: string) => Date.parse(day + "T00:00:00Z") / DAY_MS;
const order = (a: Measurement, b: Measurement) => a.day.localeCompare(b.day) ||
  a.time.localeCompare(b.time) || a.recordedAt.localeCompare(b.recordedAt);
export const byDate = (measurements: Measurement[]) => [...measurements].sort(order);
const numberFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 });
export const kgText = (kg: number) => numberFormat.format(kg);

const median = (numbers: number[]) => {
  const values = [...numbers].sort((a, b) => a - b);
  const center = Math.floor(values.length / 2);
  return values.length % 2 ? values[center] : (values[center - 1] + values[center]) / 2;
};
const mean = (numbers: number[]) => numbers.reduce((total, value) => total + value, 0) / numbers.length;
export type Point = { x: number; kg: number };
export function dailyValues(measurements: Measurement[]): Point[] {
  const groups = new Map<number, number[]>();
  for (const measurement of measurements) {
    const day = dayNumber(measurement.day);
    const items = groups.get(day) ?? [];
    items.push(measurement.kg);
    groups.set(day, items);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([x, items]) => ({ x, kg: median(items) }));
}

export function rollingTrend(days: Point[]) {
  return days.flatMap((point, index) => {
    const recent = days.slice(Math.max(0, index - 6), index + 1)
      .filter(day => day.x >= point.x - 6);
    return recent.length >= 3 ? [{ x: point.x + 0.5, kg: mean(recent.map(day => day.kg)) }] : [];
  });
}

function weeklyRates(points: Point[]) {
  const rates: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const elapsed = points[j].x - points[i].x;
      if (elapsed >= 4) rates.push((points[j].kg - points[i].kg) * 7 / elapsed);
    }
  }
  return rates;
}

export function summary(days: Point[], end: number) {
  const week = days.filter(point => point.x >= end - 6 && point.x <= end);
  const recent = days.filter(point => point.x >= end - 27 && point.x <= end);
  const sufficient = recent.length >= 5 && recent.at(-1)!.x - recent[0].x >= 14 && recent.at(-1)!.x >= end - 6;
  const rates = sufficient ? weeklyRates(recent) : [];
  return {
    average: week.length >= 3 ? mean(week.map(point => point.kg)) : null,
    weekly: rates.length ? median(rates) : null,
  };
}

export const projectionHorizons = [30, 60, 90] as const;
export type ProjectionHorizon = typeof projectionHorizons[number];
const MAX_TARGET_DAYS = 365;
interface WeightTrend {
  lastDay: number;
  weeklyRate: number;
  weightAt: (day: number) => number;
}

export function fitWeightTrend(days: Point[], today: number): WeightTrend | null {
  const recent = days.filter(point => point.x >= today - 34 && point.x <= today);
  const last = recent.at(-1);
  if (!last || recent.length < 7 || last.x - recent[0].x < 21 || today - last.x > 4) return null;
  if (recent.some((point, index) => index > 0 && point.x - recent[index - 1].x > 8)) return null;

  // Median pairwise slope and a median intercept limit the effect of isolated outliers.
  const weekly = median(weeklyRates(recent));
  if (!Number.isFinite(weekly) || Math.abs(weekly) < 0.1) return null;
  const perDay = weekly / 7;
  const fitted = median(recent.map(point => point.kg - perDay * (point.x - last.x)));
  const residuals = recent.map(point => Math.abs(point.kg - fitted - perDay * (point.x - last.x))).sort((a, b) => a - b);
  const fittedChange = Math.abs(perDay * (last.x - recent[0].x));
  const tolerance = Math.min(0.85, Math.max(0.35, fittedChange / 2));
  if (residuals[Math.floor((residuals.length - 1) * 0.8)] > tolerance) return null;

  return { lastDay: last.x, weeklyRate: weekly, weightAt: day => fitted + perDay * (day - last.x) };
}

export function projectWeight(trend: WeightTrend, today: number, horizon: ProjectionHorizon): [Point, Point] | null {
  const finish = today + horizon;
  const projected = trend.weightAt(finish);
  if (projected <= 0 || projected > 1000) return null;
  return [{ x: trend.lastDay + 0.5, kg: trend.weightAt(trend.lastDay) }, { x: finish + 0.5, kg: projected }];
}

export function projectTarget(trend: WeightTrend, today: number, target: number): number | "away" | "beyond" {
  const daysToTarget = (target - trend.weightAt(today)) * 7 / trend.weeklyRate;
  if (daysToTarget <= 0) return "away";
  if (daysToTarget > MAX_TARGET_DAYS) return "beyond";
  return Math.round(today + daysToTarget);
}

export function measurementX(value: Measurement) {
  const [hour, minute] = value.time.split(":").map(Number);
  return dayNumber(value.day) + (value.time ? (hour * 60 + minute) / 1440 : 0.5);
}
export const ranges = ["7D", "30D", "90D", "1Y", "All"] as const;
export type Range = typeof ranges[number];
export function startOfRange(range: Range, lastDay: string, firstMeasurement?: string) {
  const end = dayNumber(lastDay);
  if (range === "All") return Math.min(end - 6, firstMeasurement ? dayNumber(firstMeasurement) : end - 29);
  if (range === "1Y") {
    const start = new Date(end * DAY_MS);
    start.setUTCFullYear(start.getUTCFullYear() - 1);
    return start.getTime() / DAY_MS + 1;
  }
  return end - parseInt(range, 10) + 1;
}
