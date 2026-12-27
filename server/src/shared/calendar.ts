import { HttpError } from "./errors.js";

export const defaultTimezone = "Europe/Vienna";
export const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const instant = (value: number) => new Date(value).toISOString();

export function calendarDate(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return NaN;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && instant(stamp).slice(0, 10) === value
    ? stamp
    : NaN;
}

export function shiftDay(day: string, count: number): string {
  return instant(calendarDate(day) + count * DAY).slice(0, 10);
}

export function resolvedTimezone(value: string): string | undefined {
  try {
    return new Intl.DateTimeFormat("en", {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export function normalizeTimezone(value: unknown): string {
  if (
    typeof value === "string" &&
    value.length <= 80 &&
    /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)
  ) {
    const resolved = resolvedTimezone(value);
    // Intl may answer with an outdated alias, such as Asia/Calcutta for
    // Asia/Kolkata, that PostgreSQL does not know. Only take its spelling.
    if (resolved)
      return resolved.toLowerCase() === value.toLowerCase() ? resolved : value;
  }
  throw new HttpError(400, "Use an IANA time zone such as Europe/Vienna.");
}

export function calendarFor(zone: string) {
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: zone,
  });
  const dayAt = (stamp: number) => formatter.format(stamp);
  const starts = new Map<string, number>();
  function startOfDay(day: string): number {
    const cached = starts.get(day);
    if (cached !== undefined) return cached;
    const utc = calendarDate(day) / 1000;
    // Search for the first second of the date. Midnight itself can be skipped or repeated.
    let lower = utc - (2 * DAY) / 1000,
      upper = utc + (2 * DAY) / 1000;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (dayAt(middle * 1000) < day) lower = middle + 1;
      else upper = middle;
    }
    const start = lower * 1000;
    starts.set(day, start);
    return start;
  }
  function buckets(day: string) {
    const start = startOfDay(day);
    const end = startOfDay(shiftDay(day, 1));
    const result = new Map<string, number>();
    for (let at = start; at < end; at += HOUR)
      result.set(instant(at), Math.min(at + HOUR, end));
    return result;
  }
  return { dayAt, buckets, startOfDay };
}

/** Converts between instants and the wall clock of one time zone. */
export function wallClock(zone: string) {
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
    const guess = start + minutes(time) * 60_000;
    // Clock changes move the wall time of the guess; correct it once.
    const shown = calendar.dayAt(guess) === day ? minutes(timeAt(guess)) : 1440;
    return guess + (minutes(time) - shown) * 60_000;
  }
  return { dayAt: calendar.dayAt, timeAt, at };
}

export const today = (zone = defaultTimezone) =>
  calendarFor(zone).dayAt(Date.now());
export function dayOf(value?: string, zone = defaultTimezone): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? calendarFor(zone).dayAt(date.getTime())
    : "";
}
export function validDay(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new HttpError(400, "Choose a date.");
  const date = new Date(value + "T12:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new HttpError(400, "Choose a valid date.");
  return value;
}
export function shift(day: string, delta: number): string {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Invalid nutrition request.");
  return value as Record<string, unknown>;
}
export function str(value: unknown, maximum: number, required = false) {
  if (
    typeof value !== "string" ||
    value.trim().length > maximum ||
    (required && !value.trim())
  )
    throw new HttpError(400, "Check the required fields and text lengths.");
  return value.trim();
}
export function amount(value: unknown, max: number, min = 0) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    throw new HttpError(
      400,
      "Enter a number between " + min + " and " + max + ".",
    );
  return value;
}
