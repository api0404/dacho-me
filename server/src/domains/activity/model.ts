import { HttpError } from "../../shared/errors.js";

import {
  HOUR,
  defaultTimezone,
  instant,
  calendarDate,
  shiftDay,
  normalizeTimezone as activityZone,
  calendarFor as activityCalendar,
} from "../../shared/calendar.js";
export {
  HOUR,
  instant,
  calendarDate,
  shiftDay,
  activityZone,
  activityCalendar,
};
const DAY = 24 * HOUR;
export const maxBackfill = 365;
export const defaultActivityZone = defaultTimezone;
const maxSteps = 100_000;
const maxSamples = (maxBackfill + 1) * 25;

function timestamp(value: unknown, label: string) {
  const parts =
    typeof value === "string" &&
    /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(
      value,
    );
  const stamp =
    parts && Number.isFinite(calendarDate(parts[1]))
      ? Date.parse(value as string)
      : NaN;
  if (!Number.isFinite(stamp))
    throw new HttpError(
      400,
      label + " must be an ISO 8601 timestamp with a UTC offset.",
    );
  return stamp;
}

export type Observations = Map<string, number>;
export interface ActivityBatch {
  timezone: string;
  windowStart: number;
  capturedAt: number;
  days: Map<string, Observations>;
  count: number;
}

export function parseActivityBatch(
  value: unknown,
  now = Date.now(),
): ActivityBatch {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Send an Apple Health synchronization document.");
  const input = value as Record<string, unknown>;
  if (
    input.version !== 1 ||
    input.source !== "apple_health" ||
    input.device !== "iphone"
  )
    throw new HttpError(
      400,
      "Use version 1, source apple_health, and device iphone.",
    );
  const timezone = activityZone(input.timezone);
  const { dayAt, buckets } = activityCalendar(timezone);
  const windowStart = timestamp(input.windowStart, "windowStart");
  const capturedAt = timestamp(input.capturedAt, "capturedAt");
  if (windowStart > capturedAt || capturedAt > now + 5 * 60_000)
    throw new HttpError(
      400,
      "Check the capture time and the start of the sync window.",
    );
  if (
    calendarDate(dayAt(capturedAt)) - calendarDate(dayAt(windowStart)) >
    maxBackfill * DAY
  )
    throw new HttpError(
      400,
      `Start the window at most ${maxBackfill} calendar days before capture.`,
    );
  if (typeof input.samples !== "string" || input.samples.length > 400_000)
    throw new HttpError(
      400,
      "Send samples as one line of text per observed hour.",
    );

  const lines = input.samples.trim() ? input.samples.trim().split(/\r?\n/) : [];
  if (lines.length > maxSamples)
    throw new HttpError(400, "Too many hourly samples.");
  const days = new Map<string, Observations>();
  const schedules = new Map<string, Map<string, number>>();
  let count = 0;
  for (const [index, line] of lines.entries()) {
    const label = "Sample line " + (index + 1);
    const fields = line.split("|");
    if (
      fields.length !== 2 ||
      !/^\d{1,6}$/.test(fields[1]) ||
      Number(fields[1]) > maxSteps
    )
      throw new HttpError(
        400,
        label + " must contain a timestamp and a whole step count.",
      );
    const at = timestamp(fields[0], label);
    const steps = Number(fields[1]);
    if (at < windowStart || (at >= capturedAt && steps !== 0))
      throw new HttpError(400, label + " falls outside the capture window.");
    const day = dayAt(at);
    const slot = instant(at);
    if (!schedules.has(day)) schedules.set(day, buckets(day));
    if (!schedules.get(day)!.has(slot))
      throw new HttpError(
        400,
        label + " is not an hourly bucket start in the sync time zone.",
      );
    // Health Fill Missing pads the query with future zero buckets. Validate
    // their format and hourly alignment, then discard them before storage.
    if (at >= capturedAt) continue;
    if (!days.has(day)) days.set(day, new Map());
    const current = days.get(day)!;
    if (current.has(slot) && current.get(slot) !== steps)
      throw new HttpError(
        400,
        label + " conflicts with another observation for the same hour.",
      );
    if (!current.has(slot)) count++;
    current.set(slot, steps);
  }
  return { timezone, windowStart, capturedAt, days, count };
}

export type BucketValues = Record<string, number>;
export interface StoredActivityDay {
  steps: BucketValues;
  captures: BucketValues;
}

export function mergeActivityDay(
  before: StoredActivityDay,
  checkpoints: BucketValues,
  samples: Observations,
  capturedAt: number,
  schedule: Map<string, number>,
) {
  const next = { steps: { ...before.steps }, captures: { ...before.captures } };
  const highWater = { ...checkpoints };
  let changed = 0,
    unchanged = 0,
    stale = 0,
    closed = 0;
  for (const [slot, steps] of samples) {
    const previousCapture = Math.max(
      before.captures[slot] ?? -Infinity,
      highWater[slot] ?? -Infinity,
    );
    if (capturedAt < previousCapture) {
      stale++;
      continue;
    }
    if (capturedAt === previousCapture && before.steps[slot] !== steps)
      throw new HttpError(
        409,
        "Two different step counts have the same capture time for one hour. Capture it again before syncing.",
      );
    highWater[slot] = capturedAt;
    const end = schedule.get(slot)!;
    if (before.steps[slot] !== steps) changed++;
    else {
      unchanged++;
      if (before.captures[slot] < end && capturedAt >= end) closed++;
    }
    next.steps[slot] = steps;
    next.captures[slot] = capturedAt;
  }
  return { next, highWater, changed, unchanged, stale, closed };
}

export function readBuckets(
  content: string,
  allowed: Map<string, number>,
  capture = false,
): BucketValues {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    /* Handled by validation below. */
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new HttpError(
      409,
      "A Daily Activity row contains invalid hourly JSON. Check the row in Notion.",
    );
  for (const [slot, value] of Object.entries(parsed)) {
    if (
      !allowed.has(slot) ||
      !Number.isSafeInteger(value) ||
      (capture
        ? value <= Date.parse(slot) || value > 8.64e15
        : value < 0 || value > maxSteps)
    )
      throw new HttpError(
        409,
        "A Daily Activity row contains invalid hourly values. Check the row in Notion.",
      );
  }
  return parsed as BucketValues;
}
