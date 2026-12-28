import { appOrigin } from "../../shared/origins.js";
import { z } from "zod";
import { activityCalendar, calendarDate, shiftDay } from "../activity/model.js";
import { HttpError } from "../../shared/errors.js";
import { wallClock } from "../../shared/calendar.js";

export const minute = 60_000;
export const dayMs = 1440 * minute;
export const regionLimit = 20;
export const historyLimit = 93;
export const categories = [
  "Home",
  "Education",
  "Work",
  "Training",
  "Social",
  "Shopping",
  "Leisure",
  "Travel",
  "Other",
];
export const endpoint = appOrigin + "/api/integrations/owntracks";
export const intakePath = "/integrations/owntracks";
export const latitude = z.number().min(-90).max(90);
export const longitude = z.number().min(-180).max(180);
export const day = z
  .string()
  .refine(
    (value) => Number.isFinite(calendarDate(value)),
    "Use a valid YYYY-MM-DD date.",
  );
const categoryName = z.string().trim().min(1).max(40);
export const zoneInput = z.strictObject({
  address: z.string().trim().min(1).max(400).nullable().optional(),
  name: z.string().trim().min(1).max(60),
  category: categoryName,
  lat: latitude,
  lon: longitude,
  radius: z.number().int().min(30).max(5000),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  icon: z.enum([
    "pin",
    "home",
    "education",
    "work",
    "training",
    "social",
    "shopping",
    "leisure",
    "travel",
  ]),
  notes: z.string().trim().max(800),
  enabled: z.boolean(),
  sync: z.boolean(),
  commute: z.boolean(),
});
export const sourceInput = z.strictObject({
  sourceKind: z.enum(["owntracks", "shortcut"]),
  linkedDeviceId: z.uuid().nullable(),
});
export type SourceInput = z.output<typeof sourceInput>;
export const deviceInput = z.strictObject({
  name: z.string().trim().min(1).max(60),
  tracker: z
    .string()
    .regex(/^[A-Za-z0-9]{2}$/)
    .transform((value) => value.toUpperCase()),
  timezone: z.string().max(80).optional(),
  sync: z.boolean().default(false),
  sourceKind: z.enum(["owntracks", "shortcut"]).default("owntracks"),
  linkedDeviceId: z.uuid().nullable().default(null),
});
export const categoryInput = z.strictObject({ name: categoryName });
export const reconstructionInput = z.strictObject({
  bridgeMinutes: z.number().int().min(30).max(1440),
  ongoingMinutes: z.number().int().min(0).max(1440),
  geofenceHours: z.number().int().min(1).max(24),
});
export type Reconstruction = z.output<typeof reconstructionInput>;
export const defaultReconstruction: Reconstruction = {
  bridgeMinutes: 1440,
  ongoingMinutes: 360,
  geofenceHours: 24,
};
export const settingsInput = z.strictObject({
  timezone: z.string().max(80).optional(),
  retentionDays: z.number().int().min(7).max(3650).nullable(),
  streetMap: z.boolean().optional(),
  reconstruction: reconstructionInput.optional(),
});
const timestamp = z.number().int().min(0).max(253402300799);
const text = z.string().max(160);
const fields = {
  tst: timestamp,
  tid: text.optional(),
  acc: z.number().min(-1).optional(),
  vac: z.number().optional(),
  alt: z.number().optional(),
  vel: z.number().optional(),
  batt: z.number().int().min(-1).max(100).optional(),
  bs: z.number().int().min(0).max(3).optional(),
  m: z.number().int().optional(),
  motionactivities: z.array(text).max(16).optional(),
  t: text.optional(),
  inregions: z.array(text).max(64).optional(),
  inrids: z.array(text).max(64).optional(),
};
const waypoint = z
  .object({
    _type: z.literal("waypoint").optional(),
    tst: timestamp,
    desc: text,
    lat: latitude.optional(),
    lon: longitude.optional(),
    rad: z.number().min(0).max(100000).optional(),
    rid: text.optional(),
    uuid: text.optional(),
    major: z.number().int().optional(),
    minor: z.number().int().optional(),
  })
  .refine((value) => (value.lat === undefined) === (value.lon === undefined));
const location = z.object({
  _type: z.literal("location"),
  ...fields,
  lat: latitude,
  lon: longitude,
});
const transition = z
  .object({
    _type: z.literal("transition"),
    ...fields,
    lat: latitude.optional(),
    lon: longitude.optional(),
    event: z.enum(["enter", "leave"]),
    wtst: timestamp.optional(),
    desc: text.optional(),
    rid: text.optional(),
  })
  .refine((value) => (value.lat === undefined) === (value.lon === undefined));
const incoming = z.union([
  location,
  transition,
  waypoint.safeExtend({ _type: z.literal("waypoint") }),
  z.object({
    _type: z.literal("waypoints"),
    waypoints: z.array(waypoint).max(64),
  }),
  z.object({
    _type: z.enum([
      "card",
      "status",
      "lwt",
      "steps",
      "request",
      "beacon",
      "configuration",
    ]),
  }),
]);
export const payload = z.union([incoming, z.array(incoming).min(1).max(256)]);
export type Payload = z.output<typeof payload>;
export type ZoneInput = z.output<typeof zoneInput>;
export type Zone = ZoneInput & {
  address: string | null;
  id: string;
  waypoint_stamp: number;
  waypoint_name: string;
};
export type Event = {
  id: number;
  device_id: string;
  sourceKind?: SourceInput["sourceKind"];
  kind: "location" | "transition" | "waypoint";
  stamp: number;
  received: number;
  lat: number | null;
  lon: number | null;
  accuracy: number | null;
  vertical_accuracy: number | null;
  altitude: number | null;
  velocity: number | null;
  battery: number | null;
  charging: number | null;
  motion: string | null;
  trigger: string | null;
  region: string | null;
  waypoint_stamp: number | null;
  region_id: string | null;
  regions: string | null;
  transition: "enter" | "leave" | null;
  radius: number | null;
};
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid Places data.");
  return result.data;
}

export function dateRange(
  timezone: string,
  from?: string,
  to?: string,
  max = historyLimit,
  now = Date.now(),
) {
  const calendar = activityCalendar(timezone);
  const today = calendar.dayAt(now);
  const first = from ?? today;
  const last = to ?? first;
  if (
    !day.safeParse(first).success ||
    !day.safeParse(last).success ||
    first > last ||
    (calendarDate(last) - calendarDate(first)) / dayMs >= max
  )
    throw new HttpError(400, `Choose a valid date range of up to ${max} days.`);
  return {
    from: first,
    to: last,
    today,
    start: calendar.startOfDay(first),
    end: calendar.startOfDay(shiftDay(last, 1)),
    calendar,
  };
}

export type PlacesCalendar = ReturnType<typeof dateRange>["calendar"];
export type PlacesDateInput = {
  from?: string;
  to?: string;
  lastDays?: number;
};

export function placesDateRange(
  timezone: string,
  input: PlacesDateInput,
  now = Date.now(),
) {
  const { from, to, lastDays } = input;
  if (lastDays === undefined)
    return dateRange(timezone, from, to, undefined, now);
  if (from !== undefined || to !== undefined)
    throw new HttpError(400, "Use lastDays or from/to, not both.");
  if (!Number.isInteger(lastDays) || lastDays < 1 || lastDays > historyLimit)
    throw new HttpError(400, `Choose between 1 and ${historyLimit} days.`);
  const today = activityCalendar(timezone).dayAt(now);
  return dateRange(
    timezone,
    shiftDay(today, 1 - lastDays),
    today,
    undefined,
    now,
  );
}

const nightStart = "00:00";
const nightEnd = "06:00";
/**
 * Counts nights per zone. A night belongs to the date of its morning and to the
 * zone that holds more than half of 00:00-06:00 local time. Nights without such
 * a zone, and a night that is still running, are not counted.
 */
export function nightsByZone(
  visits: readonly { zoneId: string; start: number; end: number }[],
  timezone: string,
  from: string,
  to: string,
  now = Date.now(),
) {
  const clock = wallClock(timezone);
  const nights = new Map<string, number>();
  for (let date = from; date <= to; date = shiftDay(date, 1)) {
    const start = clock.at(date, nightStart);
    const end = clock.at(date, nightEnd);
    if (end > now) break;
    const time = new Map<string, number>();
    for (const visit of visits) {
      const shared = Math.min(end, visit.end) - Math.max(start, visit.start);
      if (shared > 0)
        time.set(visit.zoneId, (time.get(visit.zoneId) ?? 0) + shared);
    }
    for (const [zone, duration] of time)
      if (duration > (end - start) / 2)
        nights.set(zone, (nights.get(zone) ?? 0) + 1);
  }
  return nights;
}

type OverviewZone = Pick<Zone, "id" | "name" | "category" | "enabled">;
type OverviewVisitStats = Pick<Zone, "id" | "name" | "category"> & {
  count: number;
  duration: number;
  average: number;
};

export function overviewZones(
  visits: readonly OverviewVisitStats[],
  selection?: { names: readonly string[]; zones: readonly OverviewZone[] },
  nights: ReadonlyMap<string, number> = new Map(),
) {
  const summarize = ({
    id,
    name,
    category,
    count,
    duration,
    average,
  }: OverviewVisitStats) => ({
    name,
    category,
    count,
    duration,
    average,
    nights: nights.get(id) ?? 0,
  });
  if (!selection) return visits.map(summarize);
  const { names, zones } = selection;
  if (new Set(names).size !== names.length)
    throw new HttpError(400, "Select distinct zone names.");
  const byId = new Map(visits.map((visit) => [visit.id, visit]));
  return names.map((name) => {
    const matches = zones.filter((zone) => zone.enabled && zone.name === name);
    if (matches.length !== 1)
      throw new HttpError(
        400,
        "Each selected name must match one enabled zone.",
      );
    const zone = matches[0]!;
    const visit = byId.get(zone.id);
    return visit
      ? summarize(visit)
      : {
          name: zone.name,
          category: zone.category,
          count: 0,
          duration: 0,
          average: null,
          nights: 0,
        };
  });
}

export function distance(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
) {
  const rad = Math.PI / 180;
  const hav =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, hav)));
}
