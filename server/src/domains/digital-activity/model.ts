import { z } from "zod";
import { domainToASCII } from "node:url";
import { isIP } from "node:net";
import { HttpError } from "../../shared/errors.js";
import {
  activityCalendar,
  activityZone,
  calendarDate,
  shiftDay,
  HOUR,
} from "../activity/model.js";

export const streamSchema = z.enum(["window", "afk", "browser"]);
export type Stream = z.infer<typeof streamSchema>;
const instant = z.iso
  .datetime()
  .refine((value) => Number.isFinite(Date.parse(value)));
const app = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N}_. +()-]+$/u);
export function publicHostname(value: string) {
  const name = domainToASCII(value.toLowerCase());
  return (
    name === value &&
    name.length <= 253 &&
    !isIP(name) &&
    name.includes(".") &&
    name
      .split(".")
      .every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) &&
    !/\.(local|localhost|internal|lan|home|test|invalid|example|onion|arpa)$/.test(
      name,
    ) &&
    /[a-z]/.test(name.split(".").at(-1) ?? "")
  );
}
const domain = z.string().refine(publicHostname);
const bounds = { start: instant, end: instant };
const windowInterval = z.strictObject({ ...bounds, app });
const afkInterval = z.strictObject({
  ...bounds,
  status: z.enum(["afk", "not-afk"]),
});
const browserInterval = z.strictObject({ ...bounds, browserApp: app, domain });
const partitionBase = {
  hourStart: instant,
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  observedThrough: instant,
};
export const partitionSchema = z.discriminatedUnion("stream", [
  z.strictObject({
    ...partitionBase,
    stream: z.literal("window"),
    intervals: z.array(windowInterval).max(2000),
  }),
  z.strictObject({
    ...partitionBase,
    stream: z.literal("afk"),
    intervals: z.array(afkInterval).max(2000),
  }),
  z.strictObject({
    ...partitionBase,
    stream: z.literal("browser"),
    intervals: z.array(browserInterval).max(2000),
  }),
]);
export type Partition = z.infer<typeof partitionSchema>;
const version = z
  .string()
  .max(80)
  .regex(/^[A-Za-z0-9._+ -]+$/);
export const batchSchema = z.strictObject({
  schemaVersion: z.literal(1),
  agentVersion: version.optional(),
  sourceVersion: version.optional(),
  partitions: z.array(z.unknown()).min(1).max(24),
});
// Keep in sync with the category_rules priority constraint and the client limit.
export const MAX_RULES = 1000;
export const RULE_BATCH = 100;
export const rulesSchema = z
  .array(
    z
      .strictObject({
        kind: z.enum(["app", "domain", "domain_suffix"]),
        pattern: z.string().trim().min(1).max(253),
        category: z.string().trim().min(1).max(50),
      })
      .refine((r) =>
        r.kind === "app"
          ? app.safeParse(r.pattern).success
          : publicHostname(r.pattern),
      ),
  )
  .max(MAX_RULES);
export const ruleBatchSchema = rulesSchema.min(1).max(RULE_BATCH);
export type Rule = z.infer<typeof rulesSchema>[number];
export const deviceInput = z.strictObject({
  label: z.string().trim().min(1).max(80),
  browserEnabled: z.boolean().default(false),
  consent: z.literal(true),
});
export const settingsInput = z.strictObject({
  timezone: z.string().max(80).optional(),
  retentionDays: z.number().int().min(7).max(365),
});
export function validPartition(
  p: Partition,
  now: number,
  retentionDays: number,
) {
  const hour = Date.parse(p.hourStart),
    through = Date.parse(p.observedThrough);
  if (
    hour % HOUR !== 0 ||
    hour < Math.floor((now - retentionDays * 24 * HOUR) / HOUR) * HOUR ||
    hour > now ||
    through < hour ||
    through > hour + HOUR ||
    through > now + 60_000
  )
    return false;
  return p.intervals.every(
    (i) =>
      Date.parse(i.start) >= hour &&
      Date.parse(i.end) <= through &&
      Date.parse(i.start) < Date.parse(i.end),
  );
}
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(400, "Invalid digital activity request.");
  return result.data;
}
export function range(input: unknown, zone: string, maxDays = 31) {
  const { from, to, device } = parse(
    z.strictObject({
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      device: z.uuid().optional(),
    }),
    input,
  );
  const calendar = activityCalendar(activityZone(zone)),
    today = calendar.dayAt(Date.now());
  const end = to ?? today,
    start = from ?? end;
  if (
    !Number.isFinite(calendarDate(start)) ||
    !Number.isFinite(calendarDate(end)) ||
    start > end ||
    end > today ||
    end > shiftDay(start, maxDays - 1)
  )
    throw new HttpError(400, "Choose a valid bounded date range.");
  const first = calendar.startOfDay(start),
    last = calendar.startOfDay(shiftDay(end, 1));
  return { from: start, to: end, device, first, last, calendar };
}
