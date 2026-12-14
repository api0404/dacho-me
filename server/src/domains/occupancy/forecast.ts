import { localHour } from "./import-contract.js";

const minute = 60_000;
export const hour = 60 * minute;
const day = 24 * hour;
const week = 7 * day;
export const profileHistory = 12 * week;
export const accuracyHistory = 8 * week;
const weeklyRetention = 0.8;
const liveHalfLife = hour;
const minimumSamples = 8;
const freshness = 10 * minute;

export type HourlyObservation = {
  start: number;
  end: number;
  lastSampledAt: number;
  percentage: number;
  samples: number;
};
export type LiveReading = {
  percentage: number;
  sampledAt: number;
  hourStart: number;
  hourEnd: number;
};

export function freshReading(reading: LiveReading | null, issuedAt: number) {
  return reading &&
    reading.sampledAt <= issuedAt &&
    reading.hourStart <= issuedAt &&
    issuedAt < reading.hourEnd &&
    issuedAt - reading.sampledAt < freshness
    ? reading
    : null;
}

export function complete(row: HourlyObservation, issuedAt: number) {
  return (
    row.samples >= minimumSamples &&
    row.end <= issuedAt &&
    row.lastSampledAt <= issuedAt
  );
}

function keys(local: ReturnType<typeof localHour>) {
  const weekend = local.weekday === "SATURDAY" || local.weekday === "SUNDAY";
  return [
    `${local.weekday}:${local.hour}`,
    `${weekend ? "weekend" : "weekday"}:${local.hour}`,
  ] as const;
}

export function historicalProfile(history: HourlyObservation[], zone: string) {
  const buckets = new Map<string, (HourlyObservation & { date: string })[]>();
  for (const row of history) {
    if (row.samples < minimumSamples) continue;
    const local = localHour(row.start, zone);
    for (const key of keys(local)) {
      const bucket = buckets.get(key) ?? [];
      bucket.push({ ...row, date: local.date });
      buckets.set(key, bucket);
    }
  }

  return (target: number, issuedAt: number) => {
    const local = localHour(target, zone);
    const [exact, broad] = keys(local);
    function average(key: string, minimumDays: number) {
      // The repeated wall-clock hour at the end of DST counts as one day.
      const byDay = new Map<string, { total: number; count: number }>();
      for (const row of buckets.get(key) ?? []) {
        if (
          row.date >= local.date ||
          row.start < issuedAt - profileHistory ||
          !complete(row, issuedAt)
        )
          continue;
        const entry = byDay.get(row.date) ?? { total: 0, count: 0 };
        entry.total += row.percentage;
        entry.count++;
        byDay.set(row.date, entry);
      }
      if (byDay.size < minimumDays) return null;
      let total = 0;
      let weightSum = 0;
      for (const [date, amounts] of byDay) {
        const age = Date.parse(local.date) - Date.parse(date);
        const weight = weeklyRetention ** (age / week);
        total += (weight * amounts.total) / amounts.count;
        weightSum += weight;
      }
      return total / weightSum;
    }
    return average(exact, 1) ?? average(broad, 2);
  };
}

export function hasWeekOfCoverage(
  history: HourlyObservation[],
  issuedAt: number,
  zone: string,
) {
  const today = localHour(issuedAt, zone).date;
  const hoursByDay = new Map<number, Set<number>>();
  for (const row of history) {
    if (row.start < issuedAt - profileHistory || !complete(row, issuedAt))
      continue;
    const local = localHour(row.start, zone);
    if (local.date >= today) continue;
    const date = Date.parse(local.date);
    const hours = hoursByDay.get(date) ?? new Set<number>();
    hours.add(local.hour);
    hoursByDay.set(date, hours);
  }
  const dates = [...hoursByDay.keys()].sort((a, b) => a - b);
  return dates.slice(0, -5).some((date, index) => {
    const coverage = dates
      .slice(index, index + 7)
      .filter((value) => value - date < week)
      .map((value) => hoursByDay.get(value)!.size);
    const minimumHours = Math.max(4, Math.ceil(0.75 * Math.max(...coverage)));
    return coverage.filter((hours) => hours >= minimumHours).length >= 6;
  });
}

type Profile = ReturnType<typeof historicalProfile>;

export function forecastAt(
  profile: Profile,
  target: number,
  issuedAt: number,
  live: LiveReading | null,
) {
  const expected = profile(target, issuedAt);
  if (expected === null) return null;
  const reading = freshReading(live, issuedAt);
  const expectedNow = reading && profile(reading.hourStart, issuedAt);
  if (!reading || expectedNow === null) return expected;
  const correction =
    (reading.percentage - expectedNow) *
    0.5 ** ((target - reading.sampledAt) / liveHalfLife);
  return Math.max(0, Math.min(100, expected + correction));
}

export function metrics(errors: number[]) {
  if (!errors.length) return null;
  const mean = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / errors.length;
  return {
    hours: errors.length,
    mae: mean(errors.map(Math.abs)),
    rmse: Math.sqrt(mean(errors.map((error) => error ** 2))),
    bias: mean(errors),
  };
}

export const forecastLeads = [55, 175] as const;
export function forecastCutoff(target: number, leadMinutes: number) {
  // The shorter lead starts just after the first five-minute poll of the prior hour.
  return target - leadMinutes * minute;
}

export function evaluateForecasts(
  history: HourlyObservation[],
  profile: Profile,
  now: number,
  liveAt: (issuedAt: number) => LiveReading | null,
  providerAt: (target: number, issuedAt: number) => number | null,
) {
  const actuals = history.filter(
    (row) => row.start >= now - accuracyHistory && complete(row, now),
  );
  return forecastLeads.map((leadMinutes) => {
    const errors: number[] = [];
    const pairedOwn: number[] = [];
    const pairedProvider: number[] = [];
    for (const actual of actuals) {
      const issuedAt = forecastCutoff(actual.start, leadMinutes);
      const expected = forecastAt(
        profile,
        actual.start,
        issuedAt,
        liveAt(issuedAt),
      );
      if (expected === null) continue;
      const error = expected - actual.percentage;
      errors.push(error);
      const provider = providerAt(actual.start, issuedAt);
      if (provider !== null) {
        pairedOwn.push(error);
        pairedProvider.push(provider - actual.percentage);
      }
    }
    return {
      leadMinutes,
      model: metrics(errors),
      pairedModel: metrics(pairedOwn),
      provider: metrics(pairedProvider),
    };
  });
}
