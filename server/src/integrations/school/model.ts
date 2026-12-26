export type SourceId = "webuntis" | "moodle";
export type SchoolItem = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  day?: string;
  location?: string;
  detail?: string;
};
// Every present kind is a complete replacement for that kind. A kind that
// could not be read is left out, so its saved items survive.
export type Pulled = {
  kinds: Record<string, SchoolItem[]>;
  unavailable: string[];
  // Set when the timetable could only be read up to this time. Saved lessons
  // after it are kept.
  timetableUntil?: Date;
};
// A timetable entry can move between these kinds without becoming a new event.
export const timetableKinds = ["lesson", "change", "cancelled", "lesson-exam"];

export class SchoolError extends Error {
  constructor(
    readonly code: "auth" | "unavailable" | "unreadable",
    message: string,
  ) {
    super(message);
  }
}

// WebUntis reports wall-clock times without an offset.
export const schoolZone = "Europe/Vienna";
const wallClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: schoolZone,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
function offset(at: number) {
  const part = Object.fromEntries(
    wallClock.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(
      part.year!,
      part.month! - 1,
      part.day!,
      part.hour!,
      part.minute!,
      part.second!,
    ) -
    Math.floor(at / 1000) * 1000
  );
}
export function schoolTime(day: string, time = "00:00"): Date {
  const wall = Date.parse(day + "T" + time + "Z");
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(wall))
    throw new SchoolError("unreadable", "The school sent an invalid date.");
  return new Date(wall - offset(wall - offset(wall)));
}
export const schoolDay = (at: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: schoolZone }).format(at);
export function addDays(day: string, days: number) {
  const next = new Date(day + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
