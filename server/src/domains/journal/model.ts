import { defaultTimezone } from "../../shared/calendar.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { activityZone, activityCalendar } from "../activity/model.js";

export const kind = z.enum([
  "workout",
  "nutrition_day",
  "calendar_day",
  "calendar_week",
]);
export const zone = z.string().max(80).default("");
export const reference = z.strictObject({
  kind,
  target: z.string().trim().min(1).max(180),
  timezone: zone,
});
export const rating = z.strictObject({
  metricId: z.uuid(),
  value: z.number().min(-1e9).max(1e9),
});
const mutation = { requestId: z.uuid() };
const existing = { id: z.uuid().optional(), revision: z.uuid().optional() };
export const entryInput = z.strictObject({
  ...mutation,
  ...existing,
  title: z.string().trim().max(160).default(""),
  body: z.string().trim().max(12000).default(""),
  effectiveDay: z.iso.date(),
  effectiveAt: z.iso.datetime({ offset: true }).nullable().default(null),
  timezone: zone,
  references: z.array(reference).max(12).default([]),
  values: z.array(rating).max(30).default([]),
  promptId: z.uuid().optional(),
});
export const metricInput = z.strictObject({
  ...mutation,
  ...existing,
  name: z.string().trim().min(1).max(100),
  meaning: z.string().trim().max(500).default(""),
  unit: z.string().trim().max(32).default("rating"),
  minimum: z.number().min(-1e9).max(1e9).default(1),
  maximum: z.number().min(-1e9).max(1e9).default(5),
  step: z.number().positive().max(1e9).default(1),
  lowAnchor: z.string().trim().max(160).default("Very low"),
  highAnchor: z.string().trim().max(160).default("Very high"),
  archived: z.boolean().default(false),
});
export const defaultsInput = z.strictObject({
  ...mutation,
  kind: z.enum([
    "workout",
    "nutrition_day",
    "calendar_day",
    "calendar_week",
    "standalone",
  ]),
  items: z
    .array(
      z.strictObject({
        metricId: z.uuid(),
        mode: z.enum(["automatic", "suggested"]),
      }),
    )
    .max(30),
});
export const ruleInput = z.strictObject({
  ...mutation,
  ...existing,
  label: z.string().trim().min(1).max(100),
  prompt: z.string().trim().max(1000).default(""),
  trigger: z.enum(["daily", "weekly", "workout", "nutrition_complete"]),
  timezone: zone,
  localTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .default("20:00"),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).default([7]),
  metricIds: z.array(z.uuid()).max(30).default([]),
  enabled: z.boolean().default(true),
});
export const removeInput = z.strictObject({
  ...mutation,
  id: z.uuid(),
  revision: z.uuid(),
  confirm: z.literal(true),
});
export const resolveInput = z.strictObject({
  ...mutation,
  id: z.uuid(),
  action: z.literal("dismiss"),
});
export const listInput = z.strictObject({
  start: z.iso.date().optional(),
  end: z.iso.date().optional(),
  query: z.string().trim().max(120).optional(),
  kind: kind.optional(),
  target: z.string().max(180).optional(),
  metricId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(30).default(15),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export type EntryInput = z.infer<typeof entryInput>;
export type MetricInput = z.infer<typeof metricInput>;
export type RuleInput = z.infer<typeof ruleInput>;
export type Reference = z.infer<typeof reference>;
export type ListInput = z.infer<typeof listInput>;
export function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success)
    throw new HttpError(
      400,
      "Invalid Journal input: " + result.error.issues[0]?.message,
    );
  return result.data;
}
export function normalizeZone(value: string) {
  return activityZone(value);
}
export function isoWeek(day: string) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const year = date.getUTCFullYear(),
    first = new Date(Date.UTC(year, 0, 1, 12));
  return (
    year +
    "-W" +
    String(
      Math.ceil(((date.getTime() - first.getTime()) / 86400000 + 1) / 7),
    ).padStart(2, "0")
  );
}
export function validWeek(value: string) {
  const m = /^(\d{4})-W(\d{2})$/.exec(value);
  return (
    !!m &&
    Number(m[1]) >= 1900 &&
    Number(m[2]) >= 1 &&
    Number(m[2]) <= Number(isoWeek(m[1] + "-12-28").slice(-2))
  );
}
export function normalizeReference(
  ref: Reference,
  fallback = defaultTimezone,
): Reference {
  const timezone = normalizeZone(ref.timezone || fallback);
  if (ref.kind === "calendar_week") {
    if (!validWeek(ref.target))
      throw new HttpError(400, "Choose a valid ISO week (YYYY-Www).");
  } else if (
    ref.kind !== "workout" &&
    !z.iso.date().safeParse(ref.target).success
  )
    throw new HttpError(400, "Choose a valid reference date.");
  return { ...ref, timezone };
}
export function validateEffective(
  input: EntryInput,
  fallback = defaultTimezone,
) {
  const timezone = normalizeZone(input.timezone || fallback);
  if (
    input.effectiveAt &&
    activityCalendar(timezone).dayAt(Date.parse(input.effectiveAt)) !==
      input.effectiveDay
  )
    throw new HttpError(
      400,
      "Effective timestamp does not belong to the selected local day.",
    );
  if (!input.body && !input.title && !input.values.length)
    throw new HttpError(
      400,
      "Write a note or record at least one observation.",
    );
  if (Boolean(input.id) !== Boolean(input.revision))
    throw new HttpError(400, "An edit requires the current revision.");
  return timezone;
}
export function checkRating(
  value: number,
  metric: { minimum: number; maximum: number; step: number },
) {
  const steps = (value - metric.minimum) / metric.step;
  if (
    !Number.isFinite(value) ||
    value < metric.minimum ||
    value > metric.maximum ||
    Math.abs(steps - Math.round(steps)) > 1e-7
  )
    throw new HttpError(
      400,
      "Observation is outside the metric scale or increment.",
    );
}
