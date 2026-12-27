import { formatDuration } from "../../shared/format";
import type { Day } from "./types";

export const inferredTime = (day: Pick<Day, "inferredDeviceTime">) =>
  day.inferredDeviceTime ?? 0;
export const unresolvedTime = (
  day: Pick<Day, "unknown" | "inferredDeviceTime">,
) => Math.max(0, day.unknown - inferredTime(day));
export const duration = (ms: number) => formatDuration(ms / 1000);
export const percent = (n: number, d: number) =>
  d > 0 ? Math.max(0, Math.min(100, (n / d) * 100)) : 0;
const palette = [
  "#769bc9",
  "#79a98f",
  "#b69156",
  "#a58abf",
  "#c88383",
  "#5fa9ae",
  "#c07fa8",
  "#9da35c",
  "#c97f56",
  "#8f949e",
];
/** Names keep their hashed colour unless a listed name already uses it. */
export function distinctColors(names: string[]): Map<string, string> {
  const colors = new Map<string, string>();
  const used = new Set<number>();
  for (const name of [...new Set(names)].sort()) {
    let index =
      Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) %
      palette.length;
    if (used.size === palette.length) used.clear();
    while (used.has(index)) index = (index + 1) % palette.length;
    used.add(index);
    colors.set(name, palette[index]);
  }
  return colors;
}
export const displayDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(
    new Date(day + "T00:00:00Z"),
  );
export const dateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString(undefined, {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "Never";
