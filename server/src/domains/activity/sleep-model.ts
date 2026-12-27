import { z } from "zod";
import { calendarFor, HOUR, shiftDay } from "../../shared/calendar.js";

export const sleepSignalKinds = ["closed", "opened", "alarm"] as const;
export type SleepSignalKind = (typeof sleepSignalKinds)[number];
export type SleepSignal = { at: number; kind: SleepSignalKind };
export type SleepEstimate = { bedtime: number | null; wake: number | null };

const localTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const sleepNightInput = z.strictObject({
  bedtime: localTime,
  wake: localTime,
  quality: z.number().int().min(1).max(5).nullable(),
});

const MINUTE = 60_000;
const shortestSleep = 3 * HOUR;
const longestSleep = 14 * HOUR;
const shortestPart = 90 * MINUTE;
const longestInterruption = 30 * MINUTE;

export type SleepClock = ReturnType<typeof sleepClock>;
/** Local wall-clock helpers. A night belongs to the date of its wake-up. */
export function sleepClock(zone: string) {
  const calendar = calendarFor(zone);
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  });
  const timeAt = (stamp: number) => formatter.format(stamp);
  const minutes = (time: string) =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  function at(day: string, time: string): number {
    const start = calendar.startOfDay(day);
    const guess = start + minutes(time) * MINUTE;
    // Clock changes move the wall time of the guess; correct it once.
    const shown = calendar.dayAt(guess) === day ? minutes(timeAt(guess)) : 1440;
    return guess + (minutes(time) - shown) * MINUTE;
  }
  const windowOf = (day: string) => ({
    start: at(shiftDay(day, -1), "18:00"),
    end: at(day, "14:00"),
  });
  /** The night a signal can describe, or undefined during the afternoon. */
  function nightAt(stamp: number): string | undefined {
    const day = calendar.dayAt(stamp);
    const time = timeAt(stamp);
    if (time >= "18:00") return shiftDay(day, 1);
    return time < "14:00" ? day : undefined;
  }
  return { dayAt: calendar.dayAt, timeAt, at, windowOf, nightAt };
}

/**
 * The longest quiet stretch of the night between two phone signals. Its start is
 * the last use before sleep and its end the first use or alarm afterwards. A side
 * without a signal stays unknown instead of being guessed.
 */
export function estimateNight(
  signals: readonly SleepSignal[],
  day: string,
  clock: SleepClock,
  now: number,
): SleepEstimate | null {
  const window = clock.windowOf(day);
  const end = Math.min(window.end, now);
  const events = signals
    .filter((signal) => signal.at >= window.start && signal.at < end)
    .sort((a, b) => a.at - b.at);
  if (!events.length) return null;

  const evening = clock.at(shiftDay(day, -1), "23:00");
  const [one, four, five, nine] = ["01:00", "04:00", "05:00", "09:00"].map(
    (time) => clock.at(day, time),
  );
  const edges = [
    { at: window.start, kind: undefined },
    ...events,
    { at: end, kind: undefined },
  ];
  const gaps = edges.slice(1).map((to, index) => {
    const from = edges[index];
    const length = to.at - from.at;
    return {
      from,
      to,
      length,
      night: Math.max(0, Math.min(to.at, nine) - Math.max(from.at, evening)),
      // An app left open for hours means the phone was locked without closing it.
      used:
        from.kind === "opened" &&
        to.kind === "closed" &&
        length <= shortestSleep,
    };
  });
  const core = gaps
    .map((gap, index) => ({ ...gap, index }))
    .filter(
      (gap) =>
        !gap.used &&
        gap.length >= shortestSleep &&
        gap.night > 0 &&
        (gap.from.kind ? !gap.to.kind || gap.length <= longestSleep : true) &&
        (gap.from.kind || gap.to.at >= four),
    )
    .sort((a, b) => b.night - a.night || b.length - a.length)[0];
  if (!core) return null;

  // Checking the phone during the night does not end it, but an alarm does.
  const partOfNight = (gap: (typeof gaps)[number]) =>
    !gap.used &&
    gap.length >= shortestPart &&
    gap.from.at >= evening &&
    gap.from.at < five &&
    gap.to.at >= one;
  let { from, to } = core;
  for (let i = core.index - 1; i >= 0; i--) {
    const gap = gaps[i];
    if (from.at - gap.to.at > longestInterruption) break;
    if (!partOfNight(gap)) continue;
    if (gap.to.kind === "alarm") break;
    from = gap.from;
  }
  for (let i = core.index + 1; i < gaps.length; i++) {
    const gap = gaps[i];
    if (to.kind === "alarm" || gap.from.at - to.at > longestInterruption) break;
    if (gap.from.kind === "alarm") break;
    if (partOfNight(gap)) to = gap.to;
  }
  return {
    bedtime: from.kind ? from.at : null,
    wake: to.kind ? to.at : null,
  };
}

const mean = (values: number[]) =>
  values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
/** Usual local times are averaged from noon, so 23:30 and 00:30 give 00:00. */
export function sleepAverages(
  nights: readonly {
    bedtime: string;
    wake: string;
    minutes: number;
    quality: number | null;
  }[],
) {
  const sinceNoon = (time: string) =>
    (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + 720) % 1440;
  const clock = (value: number | null) => {
    if (value === null) return null;
    const minutes = (Math.round(value) + 720) % 1440;
    return [Math.floor(minutes / 60), minutes % 60]
      .map((part) => String(part).padStart(2, "0"))
      .join(":");
  };
  const bedtimes = nights.map((night) => sinceNoon(night.bedtime));
  const wakes = nights.map((night, index) => {
    const wake = sinceNoon(night.wake);
    return wake > bedtimes[index] ? wake : wake + 1440;
  });
  return {
    confirmedNights: nights.length,
    minutes: mean(nights.map((night) => night.minutes)),
    bedtime: clock(mean(bedtimes)),
    wake: clock(mean(wakes)),
    quality: mean(nights.flatMap((night) => night.quality ?? [])),
  };
}
