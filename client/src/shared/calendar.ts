import { ref } from "vue";
export const defaultTimezone = "Europe/Vienna";
export const accountTimezone = ref(defaultTimezone);
// Building a formatter is slow, and charts ask for many days at once.
const dayFormats = new Map<string, Intl.DateTimeFormat>();
/** The calendar day of an instant, in the account calendar unless a zone is given. */
export function calendarDay(
  value: Date | number = Date.now(),
  zone = accountTimezone.value,
) {
  let format = dayFormats.get(zone);
  if (!format)
    dayFormats.set(
      zone,
      (format = new Intl.DateTimeFormat("sv-SE", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })),
    );
  return format.format(value);
}
export function setCalendarTimezone(value?: string) {
  accountTimezone.value = value || defaultTimezone;
}

// Calendar days have no time zone, so UTC days of equal length count them.
export const shiftDay = (day: string, count: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + count * 86_400_000)
    .toISOString()
    .slice(0, 10);
/** 0 for Monday to 6 for Sunday. */
export const weekdayIndex = (day: string) =>
  (new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7;
/** The Monday of the week. */
export const weekStart = (day: string) => shiftDay(day, -weekdayIndex(day));

/**
 * The instant of a wall-clock time, or undefined if a clock change skips it.
 * A time that occurs twice means the first occurrence.
 */
export function zonedInstant(
  day: string,
  time: string,
  zone = accountTimezone.value,
): Date | undefined {
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  // The wall-clock time read as UTC, compared as such with the zone's clock.
  const wall = Date.parse(day + "T" + time + ":00Z");
  if (!Number.isFinite(wall)) return undefined;
  const shown = (at: number) =>
    Date.parse(clock.format(at).replace(" ", "T") + ":00Z");
  const matches = [wall - 86_400_000, wall + 86_400_000]
    .map((near) => wall - (shown(near) - near))
    .filter((at) => shown(at) === wall);
  return matches.length ? new Date(Math.min(...matches)) : undefined;
}
