export const DAY_MS = 86_400_000;
export const dayNumber = (day: string) =>
  Date.parse(day + "T00:00:00Z") / DAY_MS;
export type Point = { x: number; kg: number };
type Measurement = { day: string; kg: number };
const median = (numbers: number[]) => {
  const values = [...numbers].sort((a, b) => a - b);
  const center = Math.floor(values.length / 2);
  return values.length % 2
    ? values[center]
    : (values[center - 1] + values[center]) / 2;
};
const mean = (numbers: number[]) =>
  numbers.reduce((a, b) => a + b, 0) / numbers.length;
export function dailyValues(measurements: Measurement[]): Point[] {
  const groups = new Map<number, number[]>();
  for (const measurement of measurements) {
    const day = dayNumber(measurement.day);
    const items = groups.get(day) ?? [];
    items.push(measurement.kg);
    groups.set(day, items);
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([x, items]) => ({ x, kg: median(items) }));
}

export function rollingTrend(days: Point[]) {
  return days.flatMap((point, index) => {
    const recent = days
      .slice(Math.max(0, index - 6), index + 1)
      .filter((day) => day.x >= point.x - 6);
    return recent.length >= 3
      ? [{ x: point.x + 0.5, kg: mean(recent.map((day) => day.kg)) }]
      : [];
  });
}

export function weeklyRates(points: Point[]) {
  const rates: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const elapsed = points[j].x - points[i].x;
      if (elapsed >= 4)
        rates.push(((points[j].kg - points[i].kg) * 7) / elapsed);
    }
  }
  return rates;
}

export function summary(days: Point[], end: number) {
  const week = days.filter((point) => point.x >= end - 6 && point.x <= end);
  const recent = days.filter((point) => point.x >= end - 27 && point.x <= end);
  const sufficient =
    recent.length >= 5 &&
    recent.at(-1)!.x - recent[0].x >= 14 &&
    recent.at(-1)!.x >= end - 6;
  const rates = sufficient ? weeklyRates(recent) : [];
  return {
    average: week.length >= 3 ? mean(week.map((point) => point.kg)) : null,
    weekly: rates.length ? median(rates) : null,
  };
}
