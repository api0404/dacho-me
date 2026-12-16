import { z } from "zod";
import { calendarFor, shiftDay } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
export const sourceNames = ["places", "digital", "activity", "nutrition", "journal"] as const;
export type Source = typeof sourceNames[number];
export const timelineInput = {
  from: z.iso.date(), to: z.iso.date(),
  sources: z.array(z.enum(sourceNames)).max(sourceNames.length).optional(),
};
export type TimelineInput = z.infer<z.ZodObject<typeof timelineInput>>;
export type EventTime =
  | { kind: "interval"; start: string; end: string }
  | { kind: "instant"; at: string; boundary?: "start" | "end" }
  | { kind: "date"; day: string };
export type Evidence = "observed" | "reported" | "estimated" | "reconstructed" | "unknown";
export type TimelineEvent = {
  id: string; source: Source; kind: string; title: string; time: EventTime;
  evidence: Evidence; status: "recorded" | "planned"; href: string;
  references: { domain: string; id: string; derived?: boolean }[];
  evidenceSegments?: {start:string;end:string;evidence:Evidence}[];
  metrics: Record<string, number | null>;
  detail?: string;
};
export function bounds(from: string, to: string, timezone: string) {
  if (from > to || to > shiftDay(from, 6)) throw new HttpError(400, "Choose up to seven inclusive calendar days.");
  const calendar = calendarFor(timezone);
  const days = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    days.push({ day, start: calendar.startOfDay(day), end: calendar.startOfDay(shiftDay(day, 1)) });
  }
  return days;
}
const iso = (value: number) => new Date(value).toISOString();
export function eventTime(day: string, start?: string | Date | null, end?: string | Date | null): EventTime {
  const a = start == null ? NaN : new Date(start).getTime();
  const b = end == null ? NaN : new Date(end).getTime();
  if (Number.isFinite(a) && Number.isFinite(b) && b > a) return { kind: "interval", start: iso(a), end: iso(b) };
  if (Number.isFinite(a)) return { kind: "instant", at: iso(a), boundary: "start" };
  if (Number.isFinite(b)) return { kind: "instant", at: iso(b), boundary: "end" };
  return { kind: "date", day };
}
export function eventOnDay(event: TimelineEvent, day: {day: string; start: number; end: number}) {
  const time = event.time;
  if (time.kind === "date") return time.day === day.day ? event : null;
  if (time.kind === "instant") {
    const at = Date.parse(time.at);
    return at >= day.start && at < day.end ? event : null;
  }
  const start = Math.max(day.start, Date.parse(time.start)), end = Math.min(day.end, Date.parse(time.end));
  if (end <= start) return null;
  const evidenceSegments=event.evidenceSegments?.flatMap(segment=>{
    const a=Math.max(start,Date.parse(segment.start)),b=Math.min(end,Date.parse(segment.end));
    return b>a?[{...segment,start:iso(a),end:iso(b)}]:[];
  });
  const metrics=evidenceSegments?{...event.metrics,reconstructedSeconds:evidenceSegments.filter(segment=>segment.evidence==="reconstructed").reduce((n,segment)=>n+(Date.parse(segment.end)-Date.parse(segment.start))/1000,0)}:event.metrics;
  return { ...event, time: { kind: "interval" as const, start: iso(start), end: iso(end) },metrics,...(evidenceSegments?{evidenceSegments}:{}) };
}
export function unionIntervals(items: {start:number;end:number}[]) {
  const result: {start:number;end:number}[] = [];
  for (const item of [...items].sort((a,b)=>a.start-b.start || a.end-b.end)) {
    if (item.end <= item.start) continue;
    const last = result.at(-1);
    if (last && item.start <= last.end) last.end = Math.max(last.end,item.end);
    else result.push({...item});
  }
  return result;
}
export function eventOrder(a: TimelineEvent, b: TimelineEvent) {
  const stamp = (e: TimelineEvent) => e.time.kind === "interval" ? e.time.start : e.time.kind === "instant" ? e.time.at : "\uffff"+e.time.day;
  return stamp(a).localeCompare(stamp(b)) || a.id.localeCompare(b.id);
}
