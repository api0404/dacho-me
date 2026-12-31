import { accountTimezone } from "./calendar.ts";

// English interface labels; numbers and calendar dates follow the browser locale.
const numbers = new Map<number, Intl.NumberFormat>();
const dates = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export function formatNumber(
  value: number | null | undefined,
  digits = 1,
): string {
  if (value == null || !Number.isFinite(value)) return "—";
  let formatter = numbers.get(digits);
  if (!formatter) {
    formatter = new Intl.NumberFormat(undefined, {
      maximumFractionDigits: digits,
    });
    numbers.set(digits, formatter);
  }
  return formatter.format(value);
}
/** One duration style everywhere: "1h 38m", "38m", "45s". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  if (seconds > 0 && seconds < 60)
    return seconds < 1 ? "<1s" : Math.floor(seconds) + "s";
  const minutes = Math.round(Math.max(0, seconds) / 60);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
    : `${minutes}m`;
}
const weights = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});
export const formatWeight = (value: number) => weights.format(value);
export const formatCalories = (value: number | null | undefined) =>
  formatNumber(value, 0);
const dayMonths = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export const formatDayMonth = (day: string) =>
  dayMonths.format(new Date(day + "T12:00:00Z"));
export const formatDate = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
    ? dates.format(new Date(day + "T12:00:00Z"))
    : "No date";
/** A calendar day in a chosen style, such as "Monday, 4 May". */
export const displayDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(
    new Date(day + "T00:00:00Z"),
  );

// Instants follow the account calendar, not the time zone of this device.
type Instant = string | number | Date;
export const formatTime = (value: Instant, zone = accountTimezone.value) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  }).format(new Date(value));
export const formatDateTime = (value: Instant, zone = accountTimezone.value) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  }).format(new Date(value));
/** The date of an instant. Use formatDate for a calendar day. */
export const formatDateOf = (value: Instant, zone = accountTimezone.value) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: zone,
  }).format(new Date(value));
