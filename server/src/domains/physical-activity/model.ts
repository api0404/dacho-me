import { dayOf, resolvedTimezone } from "../../shared/calendar.js";
import { inputParser } from "../../shared/validation.js";
import { z } from "zod";
const sportNames: Record<string, string> = {
  ski: "Alpine skiing",
  skiing: "Alpine skiing",
  "alpine skiing": "Alpine skiing",
  "table tennis": "Table tennis",
  "ping pong": "Table tennis",
  bouldering: "Bouldering",
  volleyball: "Volleyball",
  hiking: "Hiking",
  swimming: "Swimming",
  running: "Running",
  cycling: "Cycling",
  "strength training": "Strength training",
};
export function normalizeSport(value: string) {
  const clean = value.trim().replace(/\s+/g, " "),
    key = clean.toLowerCase();
  return sportNames[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}
export const manualInput = z
  .object({
    requestId: z.uuid(),
    sport: z.string().trim().min(1).max(80).transform(normalizeSport),
    day: z.iso.date(),
    timezone: z.string().max(80).optional(),
    startedAt: z.iso.datetime({ offset: true }).optional(),
    completedAt: z.iso.datetime({ offset: true }).optional(),
    durationSeconds: z.number().int().min(1).max(86400).optional(),
    title: z.string().trim().max(160).default(""),
    location: z.string().trim().max(160).default(""),
    notes: z.string().max(4000).default(""),
    rpe: z.number().int().min(0).max(10).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!!v.startedAt !== !!v.completedAt)
      ctx.addIssue({
        code: "custom",
        message: "Supply both interval boundaries.",
      });
    const zone = v.timezone && resolvedTimezone(v.timezone);
    if (v.timezone && !zone)
      ctx.addIssue({ code: "custom", message: "Invalid timezone." });
    if (v.startedAt && v.completedAt) {
      const seconds =
        (Date.parse(v.completedAt) - Date.parse(v.startedAt)) / 1000;
      if (
        !Number.isInteger(seconds) ||
        seconds <= 0 ||
        seconds > 86400 ||
        (v.durationSeconds !== undefined && v.durationSeconds !== seconds)
      )
        ctx.addIssue({
          code: "custom",
          message: "Invalid activity interval or duration.",
        });
      if (!v.timezone)
        ctx.addIssue({
          code: "custom",
          message: "An interval requires a timezone.",
        });
      else if (zone && dayOf(v.startedAt, zone) !== v.day)
        ctx.addIssue({
          code: "custom",
          message: "Activity date must match local start.",
        });
    }
  });
export type ManualInput = z.infer<typeof manualInput>;
export const parse = inputParser("Invalid activity input.");

// User-owned annotations are independent of provider-owned session fields.
export const annotationInput = z.strictObject({
  requestId: z.uuid(),
  rpe: z.number().int().min(0).max(10).nullable(),
  notes: z.string().max(4000),
  // Omitted preserves the current interval; null restores graph estimates.
  interval: z
    .strictObject({
      start: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
      end: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
      timezone: z.string().min(1).max(80),
    })
    .nullable()
    .optional(),
});
export type AnnotationInput = z.infer<typeof annotationInput>;
