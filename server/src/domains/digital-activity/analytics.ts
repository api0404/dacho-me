import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { shiftDay, HOUR } from "../activity/model.js";
import { range, type Stream, type Rule } from "./model.js";
import { rules, devices } from "./store.js";
export type Interval = {
  device: string;
  stream: Stream;
  start: number;
  end: number;
  app: string | null;
  domain: string | null;
  afk: string | null;
};
export type Span = {
  device: string;
  start: number;
  end: number;
  state: "active" | "afk" | "unknown";
  reason?:
    "afk_conflict" | "afk_missing" | "window_conflict" | "window_missing";
  inferred?: true;
  app: string | null;
  domain: string | null;
};
const normalized = (value: string) => value.toLowerCase().replace(/\.exe$/, "");
// Foreground switches are evidence of interaction, not proof of continuous activity.
const INFERENCE_RADIUS = 5 * 60_000;
const SWITCH_GAP = 5_000;

// Process contiguous AFK-conflict blocks independently. Never bridge missing
// observations, infer from static foreground alone, or count a window gap.
function inferConflicts(spans: Span[]): Span[] {
  const result: Span[] = [];
  for (let i = 0; i < spans.length;) {
    if (spans[i].reason !== "afk_conflict") {
      result.push(spans[i++]);
      continue;
    }
    let j = i + 1;
    while (
      j < spans.length &&
      spans[j].reason === "afk_conflict" &&
      spans[j].start === spans[j - 1].end
    )
      j++;
    const ranges: { start: number; end: number }[] = [];
    let prior: Span | undefined;
    for (let k = i; k < j; k++) {
      const span = spans[k];
      if (!span.app) continue;
      if (
        prior &&
        prior.app !== span.app &&
        span.start - prior.end <= SWITCH_GAP
      ) {
        const start = Math.max(spans[i].start, span.start - INFERENCE_RADIUS);
        const end = Math.min(spans[j - 1].end, span.start + INFERENCE_RADIUS);
        const last = ranges.at(-1);
        if (last && last.end >= start) last.end = Math.max(last.end, end);
        else ranges.push({ start, end });
      }
      prior = span;
    }
    let n = 0;
    for (let k = i; k < j; k++) {
      const span = spans[k];
      if (!span.app) {
        result.push(span);
        continue;
      }
      let at = span.start;
      while (n < ranges.length && ranges[n].end <= at) n++;
      while (n < ranges.length && ranges[n].start < span.end) {
        const range = ranges[n];
        const start = Math.max(at, range.start);
        const end = Math.min(span.end, range.end);
        if (at < start) result.push({ ...span, start: at, end: start });
        if (start < end) result.push({ ...span, start, end, inferred: true });
        at = end;
        if (range.end <= at) n++;
        else break;
      }
      if (at < span.end) result.push({ ...span, start: at });
    }
    i = j;
  }
  return result;
}

export function sweep(rows: Interval[], first: number, last: number): Span[] {
  const groups = new Map<string, Interval[]>();
  for (const row of rows) {
    const a = groups.get(row.device) ?? [];
    a.push(row);
    groups.set(row.device, a);
  }
  const result: Span[] = [];
  for (const [device, items] of groups) {
    const events = new Map<number, { add: Interval[]; remove: Interval[] }>();
    const event = (n: number) => {
      let e = events.get(n);
      if (!e) {
        e = { add: [], remove: [] };
        events.set(n, e);
      }
      return e;
    };
    for (const i of items) {
      const start = Math.max(first, i.start),
        end = Math.min(last, i.end);
      if (start >= end) continue;
      event(start).add.push(i);
      event(end).remove.push(i);
    }
    const times = [...events.keys()].sort((a, b) => a - b);
    // Maintain multiplicities, not a repeatedly scanned active set. This
    // remains O(n log n) for adversarially overlapping observations.
    const windows = new Map<string, number>(),
      afks = new Map<string, number>();
    const browsers = new Map<string, Map<string, number>>();
    let activeCount = 0;
    const adjust = (map: Map<string, number>, key: string, delta: number) => {
      const count = (map.get(key) ?? 0) + delta;
      if (count <= 0) map.delete(key);
      else map.set(key, count);
    };
    const update = (row: Interval, delta: number) => {
      activeCount += delta;
      if (row.stream === "window" && row.app)
        adjust(windows, normalized(row.app), delta);
      else if (row.stream === "afk" && row.afk) adjust(afks, row.afk, delta);
      else if (row.stream === "browser" && row.app && row.domain) {
        const app = normalized(row.app),
          domains = browsers.get(app) ?? new Map<string, number>();
        adjust(domains, row.domain, delta);
        if (domains.size) browsers.set(app, domains);
        else browsers.delete(app);
      }
    };
    const only = (map: Map<string, number> | undefined) =>
      map?.size === 1 ? (map.keys().next().value ?? null) : null;
    const deviceSpans: Span[] = [];
    let prior: Span | undefined;
    for (let i = 0; i < times.length - 1; i++) {
      const start = times[i],
        end = times[i + 1],
        e = events.get(start)!;
      for (const row of e.remove) update(row, -1);
      for (const row of e.add) update(row, 1);
      if (!activeCount) continue;
      const app = only(windows),
        afk = only(afks);
      const state =
        afk === "afk" ? "afk" : afk === "not-afk" && app ? "active" : "unknown";
      const reason: Span["reason"] =
        state !== "unknown"
          ? undefined
          : afks.size > 1
            ? "afk_conflict"
            : windows.size > 1
              ? "window_conflict"
              : !afk
                ? "afk_missing"
                : "window_missing";
      const domain = state !== "afk" && app ? only(browsers.get(app)) : null;
      if (
        prior &&
        prior.end === start &&
        prior.state === state &&
        prior.reason === reason &&
        prior.app === app &&
        prior.domain === domain
      )
        prior.end = end;
      else {
        prior = {
          device,
          start,
          end,
          state,
          app,
          domain,
          ...(reason ? { reason } : {}),
        };
        deviceSpans.push(prior);
      }
    }
    for (const span of inferConflicts(deviceSpans)) result.push(span);
  }
  return result.sort(
    (a, b) => a.start - b.start || a.device.localeCompare(b.device),
  );
}
type Matcher = {
  exact: Map<string, number>;
  suffix: Map<string, number>;
};
const matchers = new WeakMap<Rule[], Matcher>();
// Index each loaded rule list once. The lowest index wins, as in a linear scan.
function matcher(categoryRules: Rule[]): Matcher {
  const cached = matchers.get(categoryRules);
  if (cached) return cached;
  const result: Matcher = { exact: new Map(), suffix: new Map() };
  categoryRules.forEach((rule, index) => {
    const map = rule.kind === "domain_suffix" ? result.suffix : result.exact;
    const key =
      rule.kind === "app"
        ? "app:" + normalized(rule.pattern)
        : rule.kind === "domain"
          ? "domain:" + rule.pattern
          : rule.pattern;
    if (!map.has(key)) map.set(key, index);
  });
  matchers.set(categoryRules, result);
  return result;
}
const NO_RULES: Rule[] = [];
export function spanCategory(s: Span, categoryRules: Rule[] = NO_RULES) {
  const { exact, suffix } = matcher(categoryRules);
  let index = Math.min(
    exact.get("app:" + s.app) ?? Infinity,
    exact.get("domain:" + s.domain) ?? Infinity,
  );
  if (index === Infinity && s.domain) {
    // Try the hostname itself, then each parent domain.
    for (let name = s.domain; ; name = name.slice(name.indexOf(".") + 1)) {
      index = Math.min(index, suffix.get(name) ?? Infinity);
      if (!name.includes(".")) break;
    }
  }
  const match = index === Infinity ? undefined : categoryRules[index];
  return (
    match?.category ??
    (/^(code|devenv|idea64|pycharm64|webstorm64)$/.test(s.app ?? "")
      ? "Development"
      : /^(chrome|msedge|firefox|brave|opera)$/.test(s.app ?? "")
        ? "Browser"
        : "Uncategorized")
  );
}
export function summarize(
  spans: Span[],
  first: number,
  last: number,
  categoryRules: Rule[] = [],
) {
  const apps = new Map<string, number>(),
    domains = new Map<string, number>(),
    categories = new Map<string, number>(),
    inferredApps = new Map<string, number>(),
    inferredDomains = new Map<string, number>(),
    inferredCategories = new Map<string, number>(),
    foregroundApps = new Map<string, number>(),
    uncertainty = new Map<string, number>();
  const points = new Map<number, number>();
  const estimatedPoints = new Map<number, number>();
  const record = (map: Map<number, number>, start: number, end: number) => {
    map.set(start, (map.get(start) ?? 0) + 1);
    map.set(end, (map.get(end) ?? 0) - 1);
  };
  let deviceTime = 0,
    afk = 0,
    unknown = 0,
    inferredDeviceTime = 0,
    foregroundDeviceTime = 0,
    switches = 0,
    sessions = 0;
  const lastActive = new Map<string, Span>();
  const add = (m: Map<string, number>, key: string, n: number) =>
    m.set(key, (m.get(key) ?? 0) + n);

  for (const s of spans) {
    const start = Math.max(first, s.start),
      end = Math.min(last, s.end);
    if (end <= start) continue;
    const n = end - start;
    if (s.app) {
      foregroundDeviceTime += n;
      add(foregroundApps, s.app, n);
    }
    if (s.state === "afk") {
      afk += n;
      continue;
    }
    if (s.state === "unknown") {
      unknown += n;
      add(uncertainty, s.reason ?? "unknown", n);
      if (s.inferred && s.app) {
        inferredDeviceTime += n;
        record(estimatedPoints, start, end);
        add(inferredApps, s.app, n);
        if (s.domain) add(inferredDomains, s.domain, n);
        add(inferredCategories, spanCategory(s, categoryRules), n);
      }
      continue;
    }
    deviceTime += n;
    record(points, start, end);
    record(estimatedPoints, start, end);
    add(apps, s.app ?? "Unknown", n);
    if (s.domain) add(domains, s.domain, n);
    add(categories, spanCategory(s, categoryRules), n);
    const previous = lastActive.get(s.device);
    if (!previous || previous.end !== start) sessions++;
    else if (previous.app !== s.app || previous.domain !== s.domain) switches++;
    lastActive.set(s.device, { ...s, start, end });
  }
  const union = (events: Map<number, number>) => {
    let total = 0,
      count = 0,
      prior = first;
    for (const [at, delta] of [...events.entries()].sort(([a], [b]) => a - b)) {
      if (count > 0) total += at - prior;
      count += delta;
      prior = at;
    }
    return total;
  };
  const unique = union(points);
  const estimatedUnique = union(estimatedPoints);
  const ranking = (m: Map<string, number>) =>
    [...m]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, milliseconds]) => ({ name, milliseconds }));
  return {
    unique,
    estimatedUnique,
    inferredDeviceTime,
    foregroundDeviceTime,
    inferredApps: ranking(inferredApps),
    inferredDomains: ranking(inferredDomains),
    inferredCategories: ranking(inferredCategories),
    foregroundApps: ranking(foregroundApps),
    uncertainty: ranking(uncertainty),
    deviceTime,
    afk,
    unknown,
    sessions,
    switches,
    apps: ranking(apps),
    domains: ranking(domains),
    categories: ranking(categories),
  };
}
export async function overview(
  user: string,
  input: unknown,
  zone: string,
  inspectSpans?: (spans: Span[]) => void,
) {
  // Revoked credentials retain history but are excluded from normal analytics.
  const { includeRevoked, ...rangeInput } = input as Record<string, unknown>;
  if (
    includeRevoked !== undefined &&
    includeRevoked !== "true" &&
    includeRevoked !== "false"
  )
    throw new HttpError(400, "Invalid includeRevoked flag.");
  const r = range(rangeInput, zone),
    last = Math.min(r.last, Date.now());
  const context = INFERENCE_RADIUS + SWITCH_GAP;
  const scanFirst = r.first - context;
  const scanLast = Math.min(Date.now(), last + context);
  const owned = (await devices(user)) as {
    id: string;
    label: string;
    revokedAt: string | null;
    createdAt: Date | string;
  }[];
  const selected = owned.filter(
    (d) =>
      (includeRevoked === "true" || !d.revokedAt) &&
      (!r.device || d.id === r.device),
  );
  const { rows } = await postgresConnection().query<{
    device: string;
    stream: Stream;
    start: Date;
    end: Date;
    app: string | null;
    domain: string | null;
    afk: string | null;
  }>(
    `SELECT device_id AS device,stream,start_at AS start,end_at AS end,app,domain,afk FROM digital_activity.intervals
    WHERE user_id=$1 AND hour_start>=$2 AND hour_start<$3 AND device_id=ANY($4::uuid[]) ORDER BY start_at LIMIT 150001`,
    [
      user,
      new Date(Math.floor(scanFirst / HOUR) * HOUR),
      new Date(scanLast),
      selected.map((d) => d.id),
    ],
  );
  if (rows.length > 150000) throw new HttpError(409, "Choose a smaller range.");
  const spans = sweep(
    rows.map((s) => ({ ...s, start: s.start.getTime(), end: s.end.getTime() })),
    scanFirst,
    scanLast,
  )
    .filter((s) => s.start < last && s.end > r.first)
    .map((s) => ({
      ...s,
      start: Math.max(s.start, r.first),
      end: Math.min(s.end, last),
    }));
  // Internal analytics consumers may aggregate intervals; never add them to the summary response.
  inspectSpans?.(spans);
  const categoryRules = await rules(user);
  const deviceStats = selected.map((d) => {
    const observed = spans.filter((s) => s.device === d.id),
      start = r.first,
      end = last;
    const summary = summarize(observed, start, end, categoryRules),
      covered = summary.deviceTime + summary.afk + summary.unknown;
    return {
      id: d.id,
      label: d.label,
      active: summary.unique,
      afk: summary.afk,
      ambiguous: summary.unknown,
      inferredDeviceTime: summary.inferredDeviceTime,
      foregroundDeviceTime: summary.foregroundDeviceTime,
      unobserved: Math.max(0, end - start - covered),
      coverage: Math.max(0, Math.min(1, covered / Math.max(1, end - start))),
    };
  });
  const daily = [];
  for (let day = r.from; day <= r.to; day = shiftDay(day, 1)) {
    const start = r.calendar.startOfDay(day),
      calendarEnd = r.calendar.startOfDay(shiftDay(day, 1)),
      end = Math.min(last, calendarEnd);
    const s = summarize(spans, start, end, categoryRules);
    daily.push({
      day,
      start,
      end,
      calendarEnd,
      unique: s.unique,
      estimatedUnique: s.estimatedUnique,
      inferredDeviceTime: s.inferredDeviceTime,
      foregroundDeviceTime: s.foregroundDeviceTime,
      deviceTime: s.deviceTime,
      afk: s.afk,
      unknown: s.unknown,
      sessions: s.sessions,
      switches: s.switches,
    });
  }
  return {
    from: r.from,
    to: r.to,
    timezone: zone,
    start: r.first,
    end: last,
    calendarEnd: r.last,
    ...summarize(spans, r.first, last, categoryRules),
    daily,
    deviceStats,
    lanes: r.from === r.to ? spans.slice(-10000) : [],
    lanesTruncated: r.from === r.to && spans.length > 10000,
    hasObservations: spans.length > 0,
  };
}
