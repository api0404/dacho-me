import type { Day } from "./types";

export const inferredTime = (day: Pick<Day, "inferredDeviceTime">) =>
  day.inferredDeviceTime ?? 0;
export const unresolvedTime = (
  day: Pick<Day, "unknown" | "inferredDeviceTime">,
) => Math.max(0, day.unknown - inferredTime(day));
export const duration = (ms: number) => {
  if (ms > 0 && ms < 60000)
    return ms < 1000 ? "<1 s" : Math.floor(ms / 1000) + " s";
  const minutes = Math.round(ms / 60000);
  return minutes >= 60
    ? Math.floor(minutes / 60) + " h " + (minutes % 60) + " min"
    : minutes + " min";
};
export const percent = (n: number, d: number) =>
  d > 0 ? Math.max(0, Math.min(100, (n / d) * 100)) : 0;
export const compactDuration = (ms: number) =>
  duration(ms)
    .replace(/(\d+) h/g, "$1h")
    .replace(/(\d+) min/g, "$1m")
    .replace(/(\d+) s/g, "$1s");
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
