import { formatDuration } from "../../shared/format.ts";

export interface SleepTimes {
  bedtime: string | null;
  wake: string | null;
  minutes: number | null;
}
export interface SleepNight {
  day: string;
  estimate: SleepTimes | null;
  confirmed: (SleepTimes & { quality: number | null }) | null;
}
export interface SleepOverview {
  timezone: string;
  day: string;
  check: boolean;
  lastSignal: { at: string; kind: "closed" | "opened" | "alarm" } | null;
  nights: SleepNight[];
}

export const sleepSignalLabels = {
  closed: "App closed",
  opened: "App opened",
  alarm: "Alarm stopped",
};
export const sleepQualities = [
  "Very poor",
  "Poor",
  "Okay",
  "Good",
  "Very good",
];

const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** Length between two local times, crossing midnight when needed. */
export function sleepLength(bedtime: string, wake: string): string {
  if (!bedtime || !wake) return "";
  const minutes = (minutesOf(wake) - minutesOf(bedtime) + 1440) % 1440;
  return minutes ? formatDuration(minutes * 60) : "";
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
export const sleepTime = (time: string | null) =>
  time ? clock.format(new Date("2000-01-01T" + time + ":00Z")) : "Unknown";
export const sleepRange = (times: SleepTimes) =>
  sleepTime(times.bedtime) + " – " + sleepTime(times.wake);

const DAY = 86_400_000;
const shiftDay = (day: string, count: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + count * DAY)
    .toISOString()
    .slice(0, 10);
/** Minutes after the noon before the night, so evenings sort before mornings. */
const sinceNoon = (time: string) => (minutesOf(time) + 720) % 1440;
const fromNoon = (minutes: number) => {
  const value = (Math.round(minutes) + 720) % 1440;
  return (
    String(Math.floor(value / 60)).padStart(2, "0") +
    ":" +
    String(value % 60).padStart(2, "0")
  );
};
const mean = (values: number[]) =>
  values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;

/** Every night of the period since the first known one, newest first. */
export function sleepHistory(overview: SleepOverview, count: number) {
  const known = new Map(overview.nights.map((night) => [night.day, night]));
  const first = [...known.keys()].sort()[0];
  if (!first) return [];
  // Until something is known about last night, it is not a missing night.
  const start = known.has(overview.day) ? 0 : 1;
  return Array.from({ length: count }, (_, index) =>
    shiftDay(overview.day, -index - start),
  )
    .filter((day) => day >= first)
    .map<SleepNight>(
      (day) => known.get(day) ?? { day, estimate: null, confirmed: null },
    );
}

export function sleepStatistics(nights: readonly SleepNight[]) {
  const confirmed = nights.flatMap((night) =>
    night.confirmed ? [night.confirmed] : [],
  );
  const bedtimes = confirmed.map((night) => sinceNoon(night.bedtime!));
  const wakes = confirmed.map((night, index) => {
    const wake = sinceNoon(night.wake!);
    return wake > bedtimes[index] ? wake : wake + 1440;
  });
  const qualities = confirmed.flatMap((night) =>
    night.quality ? [night.quality] : [],
  );
  const bedtime = mean(bedtimes),
    wake = mean(wakes);
  return {
    confirmed: confirmed.length,
    minutes: mean(confirmed.map((night) => night.minutes!)),
    bedtime: bedtime == null ? null : sleepTime(fromNoon(bedtime)),
    wake: wake == null ? null : sleepTime(fromNoon(wake)),
    variation:
      bedtime == null || bedtimes.length < 3
        ? null
        : mean(bedtimes.map((value) => Math.abs(value - bedtime))),
    quality: mean(qualities),
    rated: qualities.length,
  };
}

/** Bars on one shared clock axis that covers every shown night. */
export function sleepChart(nights: readonly SleepNight[]) {
  const rows = nights.map((night) => {
    const times = night.confirmed ?? night.estimate;
    const start =
      times?.bedtime && times.minutes ? sinceNoon(times.bedtime) : null;
    return { night, times, start, end: (start ?? 0) + (times?.minutes ?? 0) };
  });
  const drawn = rows.filter((row) => row.start != null);
  const step = 180;
  const from =
    Math.floor(Math.min(600, ...drawn.map((row) => row.start!)) / step) * step;
  const to =
    Math.ceil(Math.max(1260, ...drawn.map((row) => row.end)) / step) * step;
  const position = (minutes: number) => ((minutes - from) / (to - from)) * 100;
  const ticks = [];
  for (let at = from; at <= to; at += step)
    ticks.push({ label: fromNoon(at).slice(0, 2), position: position(at) });
  return {
    ticks,
    rows: rows.map(({ night, times, start, end }) => ({
      night,
      times,
      bar:
        start == null
          ? null
          : { start: position(start), width: position(end) - position(start) },
    })),
  };
}

/** Weekly means from the first confirmed week on; empty weeks stay empty. */
export function sleepWeeks(overview: SleepOverview, count = 12) {
  const weekOf = (day: string) =>
    shiftDay(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7));
  const values = new Map<string, number[]>();
  for (const night of overview.nights) {
    if (!night.confirmed) continue;
    const week = weekOf(night.day);
    values.set(week, [...(values.get(week) ?? []), night.confirmed.minutes!]);
  }
  const first = [...values.keys()].sort()[0];
  if (!first) return [];
  const latest = weekOf(overview.day);
  return Array.from({ length: count }, (_, index) =>
    shiftDay(latest, (index + 1 - count) * 7),
  )
    .filter((start) => start >= first)
    .map((start) => {
      const minutes = values.get(start) ?? [];
      return { start, minutes: mean(minutes), count: minutes.length };
    });
}
