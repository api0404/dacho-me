import { localHour } from "./import-contract.js";

const minute = 60_000;
const hour = 60 * minute;
export const recommendationHorizon = 3 * hour;
const timeBeforeBed = 90 * minute;
const quiet = 40;
const busy = 70;
const improvement = 15;

type Forecast = {
  start: number;
  baseline: number | null;
  provider: number | null;
};
type Recommendation =
  | { kind: "now" | "busy" | "bedtime" }
  | { kind: "wait" | "forecast"; start: number; percentage: number };

function nightClock(timestamp: number, zone: string) {
  const local = localHour(timestamp, zone);
  const minutes = local.hour * 60 + local.minute;
  // Times before 04:00 belong to the previous evening for bedtime purposes.
  return minutes >= 240
    ? { date: local.date, minutes }
    : {
        date: new Date(Date.parse(local.date) - 24 * hour)
          .toISOString()
          .slice(0, 10),
        minutes: minutes + 1440,
      };
}

export function recommendTraining(
  slots: Forecast[],
  live: number | null,
  now: number,
  bedtime: string | null,
  zone: string,
): Recommendation | null {
  const night = bedtime ? nightClock(now, zone).date : "";
  const time = bedtime?.split(":").map(Number);
  const cutoff = time ? time[0] * 60 + time[1] + (time[0] < 4 ? 1440 : 0) : 0;
  function fits(start: number) {
    if (!bedtime) return true;
    const finish = nightClock(start + timeBeforeBed, zone);
    return finish.date === night && finish.minutes <= cutoff;
  }

  if (!fits(now)) return { kind: "bedtime" };
  if (live !== null && live < quiet) return { kind: "now" };
  let hasForecast = false;
  for (const slot of [...slots].sort((a, b) => a.start - b.start)) {
    if (
      slot.start <= now ||
      slot.start > now + recommendationHorizon ||
      !fits(slot.start)
    )
      continue;
    const percentage = slot.baseline ?? slot.provider;
    if (percentage === null) continue;
    hasForecast = true;
    if (live === null ? percentage < quiet : live - percentage >= improvement)
      return {
        kind: live === null ? "forecast" : "wait",
        start: slot.start,
        percentage,
      };
  }
  if (live === null) return null;
  if (live < busy) return { kind: "now" };
  return hasForecast ? { kind: "busy" } : null;
}
