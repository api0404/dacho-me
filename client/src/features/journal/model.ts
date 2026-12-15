import { accountTimezone } from "../../shared/calendar.ts";
export type Kind =
  "workout" | "nutrition_day" | "calendar_day" | "calendar_week";
export type Reference = {
  kind: Kind;
  target: string;
  timezone: string;
  available?: boolean;
  label?: string;
  url?: string;
};
export type Metric = {
  id: string;
  name: string;
  meaning: string;
  unit: string;
  minimum: number;
  maximum: number;
  step: number;
  lowAnchor: string;
  highAnchor: string;
  archived: boolean;
  revision: string;
};
export type Value = { metricId: string; value: number };
export type Entry = {
  id: string;
  revision: string;
  title: string;
  body: string;
  effectiveDay: string;
  effectiveAt: string | null;
  timezone: string;
  references: Reference[];
  values: Value[];
};
export type Rule = {
  id: string;
  revision: string;
  label: string;
  prompt: string;
  trigger: "daily" | "weekly" | "workout" | "nutrition_complete";
  timezone: string;
  localTime: string;
  weekdays: number[];
  metricIds: string[];
  enabled: boolean;
};
export type Prompt = {
  id: string;
  label: string;
  prompt: string;
  kind: Kind;
  target: string;
  timezone: string;
  subjectDay: string;
  metricIds: string[];
  reference: { available: boolean; label: string };
};
export type Default = {
  kind: Kind | "standalone";
  metricId: string;
  mode: "automatic" | "suggested";
};
export const kinds: Kind[] = [
  "calendar_day",
  "calendar_week",
  "nutrition_day",
  "workout",
];
export const names: Record<Kind, string> = {
  calendar_day: "Day",
  calendar_week: "ISO week",
  nutrition_day: "Nutrition day",
  workout: "Workout",
};
export const timezone = () =>
  accountTimezone.value;
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export function journalHref(
  kind?: Kind,
  target?: string,
  day?: string | null,
  prompt?: string,
) {
  const p = new URLSearchParams({ view: "journal" });
  if (kind && target) {
    p.set("kind", kind);
    p.set("target", target);
  }
  if (day) p.set("day", day);
  if (prompt) p.set("prompt", prompt);
  return "/more?" + p;
}
