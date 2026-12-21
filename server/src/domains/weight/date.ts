import { defaultTimezone } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";

const localClock = (timezone: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
const localMinute = (date: Date, timezone: string) =>
  localClock(timezone).format(date).replace(" ", "T");
export const localTime = (date: Date, timezone = defaultTimezone) =>
  localMinute(date, timezone).slice(11);

export function dateValue(
  day: string,
  time: unknown,
  timezone = defaultTimezone,
): string {
  if (time == null || time === "") return day;
  if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new HttpError(400, "Enter a time in hours and minutes.");
  const requested = day + "T" + time;
  const utc = Date.parse(requested + ":00Z");
  // Sample both sides of a potential offset change and round-trip through the source timezone.
  const offsets = new Set(
    [-24, 0, 24].map((hours) => {
      const sample = new Date(utc + hours * 3_600_000);
      return (
        Date.parse(localMinute(sample, timezone) + ":00Z") - sample.getTime()
      );
    }),
  );
  const candidates = [...offsets]
    .map((offset) => new Date(utc - offset))
    .filter((date) => localMinute(date, timezone) === requested);
  if (candidates.length !== 1)
    throw new HttpError(
      422,
      "That time is missing or repeated in the selected time zone because of the clock change. Choose another time or leave it blank.",
    );
  return candidates[0].toISOString();
}
