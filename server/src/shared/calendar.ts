import { HttpError } from "./errors.js";

const vienna = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Vienna",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const today = () => vienna.format(new Date());
export function dayOf(value?: string): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? vienna.format(date) : "";
}
export function validDay(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new HttpError(400, "Choose a date.");
  const date = new Date(value + "T12:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new HttpError(400, "Choose a valid date.");
  return value;
}
export function shift(day: string, delta: number): string {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Invalid nutrition request.");
  return value as Record<string, unknown>;
}
export function str(value: unknown, maximum: number, required = false) {
  if (
    typeof value !== "string" ||
    value.trim().length > maximum ||
    (required && !value.trim())
  )
    throw new HttpError(400, "Check the required fields and text lengths.");
  return value.trim();
}
export function amount(value: unknown, max: number, min = 0) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    throw new HttpError(
      400,
      "Enter a number between " + min + " and " + max + ".",
    );
  return value;
}
