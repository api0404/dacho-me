import type { Day, Rule, Span } from "./types";

export type Basis = "estimated" | "confirmed";
export interface TimelineFilters {
  app: string;
  domain: string;
  category: string;
  shortUncertain: boolean;
}
export const noTimelineFilters = (): TimelineFilters => ({
  app: "",
  domain: "",
  category: "",
  shortUncertain: false,
});
/** Matches the server limit. */
export const maxRules = 1000;

export const uniqueTime = (day: Day, basis: Basis) =>
  basis === "estimated" ? (day.estimatedUnique ?? day.unique) : day.unique;
export const summedTime = (day: Day, basis: Basis) =>
  day.deviceTime + (basis === "estimated" ? (day.inferredDeviceTime ?? 0) : 0);

export const uniqueNames = (names: (string | null)[]) =>
  [...new Set(names.filter((name): name is string => !!name))].sort((a, b) =>
    a.localeCompare(b),
  );
export const observedIdentity = (span: Span) =>
  span.state !== "afk" && !!span.app;
export const uncertaintyLabel = (span: Span) => {
  if (span.inferred) return "Inferred active · conflicting AFK status";
  if (!span.reason) return "Uncertain";
  return {
    afk_conflict: "Conflicting AFK status",
    afk_missing: "AFK status missing",
    window_conflict: "Conflicting foreground windows",
    window_missing: "Foreground window missing",
  }[span.reason];
};

const normalizeApp = (name: string) => name.toLowerCase().replace(/\.exe$/, "");
/** Exact rules come before suffix rules; the first match in each group wins. */
export function categoryFor(
  rules: Rule[],
  app: string | null,
  domain: string | null,
) {
  const match =
    rules.find((rule) =>
      rule.kind === "app"
        ? app === normalizeApp(rule.pattern)
        : rule.kind === "domain" && domain === rule.pattern,
    ) ??
    rules.find(
      (rule) =>
        rule.kind === "domain_suffix" &&
        !!domain &&
        (domain === rule.pattern || domain.endsWith("." + rule.pattern)),
    );
  if (match) return match.category;
  if (/^(code|devenv|idea64|pycharm64|webstorm64)$/.test(app ?? ""))
    return "Development";
  return /^(chrome|msedge|firefox|brave|opera)$/.test(app ?? "")
    ? "Browser"
    : "Uncategorized";
}
const ruleName = ({ kind, pattern }: Rule) =>
  kind === "app" ? normalizeApp(pattern) : pattern;
const sameRule = (a: Rule, b: Rule) =>
  a.kind === b.kind && ruleName(a) === ruleName(b);
export const withoutRule = (rules: Rule[], rule: Rule) =>
  rules.filter((item) => !sameRule(item, rule));
/**
 * Puts a rule first and replaces an existing one for the same name. A rule for a
 * domain and its subdomains stays behind rules for those subdomains.
 */
export function withRule(rules: Rule[], rule: Rule): Rule[] {
  const rest = withoutRule(rules, rule);
  let position = 0;
  if (rule.kind === "domain_suffix")
    rest.forEach((item, index) => {
      if (item.kind === rule.kind && item.pattern.endsWith("." + rule.pattern))
        position = index + 1;
    });
  rest.splice(position, 0, { ...rule, pattern: ruleName(rule) });
  return rest;
}
/** Rules by category in alphabetical order, for people rather than for matching. */
export function rulesByCategory(rules: Rule[]) {
  return uniqueNames(rules.map((rule) => rule.category)).map((category) => ({
    category,
    rules: rules
      .filter((rule) => rule.category === category)
      .sort((a, b) => a.pattern.localeCompare(b.pattern)),
  }));
}

/** Joins adjacent equal intervals of a device. Returns the newest first. */
export function mergeSpans(lanes: Span[]) {
  const merged: Span[] = [];
  for (const span of [...lanes].sort(
    (a, b) =>
      a.device.localeCompare(b.device) || a.start - b.start || a.end - b.end,
  )) {
    const previous = merged.at(-1);
    if (
      previous &&
      previous.device === span.device &&
      previous.end === span.start &&
      previous.state === span.state &&
      previous.reason === span.reason &&
      previous.inferred === span.inferred &&
      previous.app === span.app &&
      previous.domain === span.domain
    )
      previous.end = span.end;
    else merged.push({ ...span });
  }
  return merged.sort(
    (a, b) =>
      b.start - a.start || b.end - a.end || a.device.localeCompare(b.device),
  );
}

export const filterTimeline = (
  spans: Span[],
  rules: Rule[],
  filters: TimelineFilters,
) =>
  spans.filter((span) => {
    if (
      !filters.shortUncertain &&
      span.state === "unknown" &&
      !span.inferred &&
      span.end - span.start < 60000
    )
      return false;
    if (!filters.app && !filters.domain && !filters.category) return true;
    return (
      observedIdentity(span) &&
      (!filters.app || span.app === filters.app) &&
      (!filters.domain || span.domain === filters.domain) &&
      (!filters.category ||
        categoryFor(rules, span.app, span.domain) === filters.category)
    );
  });

/** Totals cover each whole hour, even when the limit cuts its entries. */
export function groupByHour(spans: Span[], zone: string, limit: number) {
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  });
  const groups = new Map<
    string,
    {
      key: string;
      label: string;
      active: number;
      inferred: number;
      spans: Span[];
    }
  >();
  for (const span of spans) {
    const parts = format.formatToParts(span.start);
    const hour = parts.find((part) => part.type === "hour")?.value ?? "00",
      offset = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
    // The offset keeps the repeated hour of a clock change apart.
    const key = hour + " " + offset;
    let group = groups.get(key);
    if (!group) {
      const label = hour + ":00 · " + offset;
      group = { key, label, active: 0, inferred: 0, spans: [] };
      groups.set(key, group);
    }
    group.spans.push(span);
    if (span.state === "active") group.active += span.end - span.start;
    if (span.inferred) group.inferred += span.end - span.start;
  }
  let remaining = limit;
  return [...groups.values()].flatMap((group) => {
    if (remaining <= 0) return [];
    const visible = group.spans.slice(0, remaining);
    remaining -= visible.length;
    return [{ ...group, spans: visible }];
  });
}
