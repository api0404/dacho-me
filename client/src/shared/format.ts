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
const weights = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});
export const formatWeight = (value: number) => weights.format(value);
export const formatCalories = (value: number | null | undefined) =>
  formatNumber(value, 0);
export const formatDate = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))
    ? dates.format(new Date(day + "T12:00:00Z"))
    : "No date";
