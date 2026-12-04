import { localHour } from "./mysports.js";

export const weekdays = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
export type TrainingBlock = { weekday: typeof weekdays[number]; start: string; end: string };
const minute = 60_000;
const hour = 60 * minute;

function minutesOfDay(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function recommendTrainingWindow(slots: { start: number; baseline: number | null; provider: number | null }[],
  blocks: TrainingBlock[], zone: string) {
  const forecasts = new Map(slots.map(slot => [slot.start, slot.baseline ?? slot.provider]));
  const windows = blocks.map(block => ({ weekday: block.weekday, start: minutesOfDay(block.start), end: minutesOfDay(block.end) }));
  let best: { start: number; end: number; percentage: number } | null = null;
  for (const [slot, percentage] of forecasts) {
    if (percentage == null) continue;
    const local = localHour(slot, zone);
    const slotMinute = local.hour * 60 + local.minute;
    for (const block of windows) {
      if (block.weekday !== local.weekday) continue;
      const duration = Math.min(60, block.end - block.start);
      const earliest = Math.max(0, block.start - slotMinute);
      const latest = block.end - slotMinute - duration;
      for (const offset of new Set([earliest, latest])) {
        if (offset < earliest || offset >= 60 || offset > latest) continue;
        const start = slot + offset * minute;
        const end = start + duration * minute;
        const localEnd = localHour(end, zone);
        if (localEnd.date !== local.date ||
            localEnd.hour * 60 + localEnd.minute !== slotMinute + offset + duration)
          continue;
        const firstPart = Math.min(duration, 60 - offset);
        const afterwards = forecasts.get(slot + hour);
        if (firstPart < duration && afterwards == null) continue;
        const average = (percentage * firstPart + (afterwards ?? percentage) * (duration - firstPart)) / duration;
        if (!best || average < best.percentage || (average === best.percentage && start < best.start))
          best = { start, end, percentage: average };
      }
    }
  }
  return best;
}
