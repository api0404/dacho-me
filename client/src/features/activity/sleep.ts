import { formatDuration } from "../../shared/format";

export interface SleepTimes {
  bedtime: string | null;
  wake: string | null;
  minutes: number | null;
}
export interface SleepNight {
  day: string;
  estimate: SleepTimes | null;
  confirmed: (SleepTimes & { quality: number | null }) | null;
}
export interface SleepOverview {
  timezone: string;
  day: string;
  check: boolean;
  lastSignal: { at: string; kind: "closed" | "opened" | "alarm" } | null;
  nights: SleepNight[];
}

export const sleepSignalLabels = {
  closed: "App closed",
  opened: "App opened",
  alarm: "Alarm stopped",
};
export const sleepQualities = [
  "Very poor",
  "Poor",
  "Okay",
  "Good",
  "Very good",
];

const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** Length between two local times, crossing midnight when needed. */
export function sleepLength(bedtime: string, wake: string): string {
  if (!bedtime || !wake) return "";
  const minutes = (minutesOf(wake) - minutesOf(bedtime) + 1440) % 1440;
  return minutes ? formatDuration(minutes * 60) : "";
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
export const sleepTime = (time: string | null) =>
  time ? clock.format(new Date("2000-01-01T" + time + ":00Z")) : "Unknown";
export const sleepRange = (times: SleepTimes) =>
  sleepTime(times.bedtime) + " – " + sleepTime(times.wake);
