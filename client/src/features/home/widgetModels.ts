import {
  completenessLabel,
  isCompleted,
  macroLabels,
  type Day,
  type Food,
  type Goals,
  type Summary,
} from "../nutrition/types";
import type { Measurement } from "../weight/model";
import type { SleepOverview } from "../activity/sleep";
import type { BodyRow } from "../weight/bodyModel";
import {
  sessionDay,
  sessionLabel,
  range,
  type Analytics,
} from "../training/model";
import { completeDay, type ActivityDay } from "../activity/model";
import {
  duration,
  coveragePercent,
  type Analysis,
  type Zone,
} from "../places/model";
import { journalHref, type Entry } from "../journal/model";
import { daysLabel, type Overview } from "../goals/model";
import type { DiscoveryResult, QueryResult, Saved } from "../analytics/model";
import { dateAt, rankedInsight, trainingOverview } from "./model";
import type { HomeCard } from "./layout";
import { widgetDefinition } from "./widgetRegistry";
export type Ranked = { name: string; milliseconds: number };
export type DigitalReport = {
  unique: number;
  estimatedUnique?: number;
  hasObservations: boolean;
  apps: Ranked[];
  categories: Ranked[];
  inferredApps?: Ranked[];
  inferredCategories?: Ranked[];
  deviceTime?: number;
  inferredDeviceTime?: number;
  unknown?: number;
  afk?: number;
  switches?: number;
  timezone?: string;
  start?: number;
  end?: number;
  calendarEnd?: number;
  lanesTruncated?: boolean;
  daily?: {
    day: string;
    unique: number;
    estimatedUnique?: number;
    afk: number;
    deviceTime: number;
    unknown?: number;
    inferredDeviceTime?: number;
  }[];
  previousDaily?: DigitalReport["daily"];
  lanes: {
    start: number;
    end: number;
    state: string;
    app: string | null;
    domain: string | null;
    inferred?: true;
  }[];
};
export type HomeExtraData = {
  sleep?: SleepOverview;
  body?: { fields: string[]; rows: BodyRow[] };
  foods?: Food[];
  places?: { report: Analysis; zones: Zone[] };
  digital?: DigitalReport;
  journal?: Entry[];
  milestones?: Overview;
  insight?: DiscoveryResult;
  savedMetrics?: Record<string, QueryResult | null>;
  sync?: {
    devices: { revokedAt: string | null; lastSuccessAt: string | null }[];
  };
  placesCoverage?: string[];
  digitalCoverage?: string[];
  journalCoverage?: string[];
};
export type WidgetSources = HomeExtraData & {
  day: string;
  today: string;
  nutrition?: Day;
  targets?: Goals;
  nutritionHistory?: Summary[];
  measurements?: Measurement[];
  training?: Analytics;
  activity?: ActivityDay[];
  saved: Saved[];
};
export type WidgetRow = {
  label: string;
  value: string;
  fraction?: number;
  secondary?: string;
  amount?: string;
  unit?: string;
  accent?: string;
  href?: string;
};
export type WidgetSegment = {
  label: string;
  value: string;
  fraction: number;
  accent: string;
};
/** One stretch of the day in the place strip, in percent of the day. */
export type DaySegment = {
  kind: "current" | "place" | "travel";
  label: string;
  start: number;
  width: number;
};
export type WidgetView = {
  /** Replaces the card label, for example with the exercise it shows. */
  title?: string;
  daySegments?: DaySegment[];
  value?: string;
  unit?: string;
  detail?: string;
  companion?: WidgetRow;
  timeline?: { label: string; value: string; secondary?: string }[];
  rows?: WidgetRow[];
  chart?: (number | null)[];
  note?: string;
  coverage?: { label: string; days: boolean[] }[];
  dates?: string[];
  chartLabels?: string[];
  chartUnit?: string;
  totalRows?: number;
  failure?: string;
  segments?: WidgetSegment[];
  context?: string;
  delta?: string;
  progress?: number;
  empty?: boolean;
  href?: string;
  action?: string;
};
const num = (v: number | null | undefined, digits = 0) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : new Intl.NumberFormat(undefined, {
        maximumFractionDigits: digits,
      }).format(v);
const signed = (v: number, digits = 1) => (v > 0 ? "+" : "") + num(v, digits);
const ratio = (a: number, b: number) =>
  b > 0 ? Math.max(0, Math.min(1, a / b)) : 0;
/** Exercise names without the equipment in parentheses, unless it tells two apart. */
export function exerciseNames(names: string[]) {
  const short = names.map((name) => name.replace(/\s*\([^()]*\)$/, "") || name);
  return names.map((name, i) =>
    short.some((other, j) => other === short[i] && names[j] !== name)
      ? name
      : short[i],
  );
}
const sorted = <T extends { day: string }>(items: T[]) =>
  [...items].sort((a, b) => a.day.localeCompare(b.day));
const limited = <T>(items: T[]) => items.slice(0, 3);
const palette = ["#82a8d1", "#86ae99", "#c4a477", "#a49cbd", "#9a9da5"];
const digitalName = (value: string) =>
  (
    ({
      brave: "Brave",
      chrome: "Chrome",
      firefox: "Firefox",
      msedge: "Microsoft Edge",
      rainbowsix: "Rainbow Six",
      windowsterminal: "Windows Terminal",
      code: "VS Code",
      explorer: "File Explorer",
      discord: "Discord",
    }) as Record<string, string>
  )[value.toLowerCase().replace(/\.exe$/, "")] ?? value;
export function combinedRanks(confirmed: Ranked[], inferred: Ranked[] = []) {
  const values = new Map<string, number>();
  for (const item of [...confirmed, ...inferred])
    values.set(item.name, (values.get(item.name) ?? 0) + item.milliseconds);
  return [...values]
    .map(([name, milliseconds]) => ({ name, milliseconds }))
    .filter((item) => item.milliseconds > 0)
    .sort(
      (a, b) => b.milliseconds - a.milliseconds || a.name.localeCompare(b.name),
    );
}
function timeRows(items: Ranked[], names = false) {
  const ranked = combinedRanks(items);
  const total = ranked.reduce((sum, item) => sum + item.milliseconds, 0);
  return ranked.slice(0, 4).map((item, i) => ({
    label: names ? digitalName(item.name) : item.name,
    value: duration(item.milliseconds),
    fraction: ratio(item.milliseconds, total),
    accent: palette[i],
  }));
}
function distribution(items: Ranked[]) {
  const ranked = combinedRanks(items);
  const total = ranked.reduce((sum, item) => sum + item.milliseconds, 0);
  const top = ranked.slice(0, 3);
  const rest = ranked
    .slice(3)
    .reduce((sum, item) => sum + item.milliseconds, 0);
  const rows = [
    ...top,
    ...(rest > 0 ? [{ name: "Other categories", milliseconds: rest }] : []),
  ];
  return rows.map((item, i) => ({
    label: item.name,
    value: duration(item.milliseconds),
    fraction: ratio(item.milliseconds, total),
    accent: palette[i],
  }));
}
const shortDay = (day: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
const timeLabel = (stamp: number, zone?: string) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(zone ? { timeZone: zone } : {}),
  }).format(stamp);
// The category totals are device-time; the hero and late usage use the union of active intervals.
export function lateDesktopTime(report: DigitalReport): number | undefined {
  const { start, end, calendarEnd, timezone } = report;
  if (
    !report.hasObservations ||
    report.lanesTruncated ||
    start == null ||
    end == null ||
    calendarEnd == null ||
    !timezone
  )
    return;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    hourCycle: "h23",
  });
  // Search the account's calendar day, rather than assuming the browser's timezone.
  let low = start,
    high = calendarEnd;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (Number(formatter.format(mid)) >= 22) high = mid;
    else low = mid + 1;
  }
  const intervals = report.lanes
    .filter(
      (l) =>
        l.state === "active" || (l.state === "unknown" && l.inferred && l.app),
    )
    .map((l) => ({ start: Math.max(low, l.start), end: Math.min(end, l.end) }))
    .filter((l) => l.end > l.start)
    .sort((a, b) => a.start - b.start);
  let total = 0,
    last = low;
  for (const interval of intervals) {
    total += Math.max(0, interval.end - Math.max(last, interval.start));
    last = Math.max(last, interval.end);
  }
  return total;
}
export function placeHistory(
  report: Analysis,
  zones: Zone[],
): NonNullable<WidgetView["timeline"]> {
  const names = new Map(zones.map((z) => [z.id, z.name]));
  const current = report.current;
  const visits: { zoneId: string; start: number; end: number }[] = [];
  for (const span of [...(report.spans ?? [])].sort(
    (a, b) => a.start - b.start,
  )) {
    if (
      span.type !== "known" ||
      !span.zoneId ||
      !names.has(span.zoneId) ||
      span.end <= span.start
    )
      continue;
    const start = Math.max(report.start, span.start),
      end = Math.min(report.end, span.end);
    if (end <= start) continue;
    const last = visits.at(-1);
    if (last && last.zoneId === span.zoneId && last.end === start)
      last.end = end;
    else visits.push({ zoneId: span.zoneId, start, end });
  }
  return visits
    .filter(
      (v) =>
        !current ||
        v.zoneId !== current.zoneId ||
        v.end <= current.start ||
        v.start >= current.end,
    )
    .reverse()
    .map((v) => ({
      label: names.get(v.zoneId)!,
      value:
        timeLabel(v.start, report.timezone) +
        " – " +
        timeLabel(v.end, report.timezone),
      secondary: duration(v.end - v.start),
    }));
}
export function placeDay(report: Analysis, zones: Zone[]): DaySegment[] {
  const names = new Map(zones.map((zone) => [zone.id, zone.name]));
  const total = report.calendarEnd - report.start;
  if (!(total > 0)) return [];
  const current = report.current;
  return (report.spans ?? []).flatMap((span) => {
    const start = Math.max(report.start, span.start),
      end = Math.min(report.end, span.end);
    const name = span.zoneId ? names.get(span.zoneId) : undefined;
    const place = span.type === "known" && name;
    if (end <= start || (!place && span.type !== "movement")) return [];
    return [
      {
        kind: !place
          ? ("travel" as const)
          : current &&
              span.zoneId === current.zoneId &&
              end > current.start &&
              start < current.end
            ? ("current" as const)
            : ("place" as const),
        label:
          (place ? name : "Travel") +
          " · " +
          timeLabel(start, report.timezone) +
          " – " +
          timeLabel(end, report.timezone),
        start: ((start - report.start) / total) * 100,
        width: ((end - start) / total) * 100,
      },
    ];
  });
}
export function widgetOptions(
  card: HomeCard,
  s: WidgetSources,
): { value: string; label: string }[] {
  switch (card.type) {
    case "strength":
      return [
        ...new Map(
          s.training?.sessions.flatMap((session) =>
            session.exercises.map(
              (e) => [e.series, { value: e.series, label: e.name }] as const,
            ),
          ) ?? [],
        ).values(),
      ].sort((a, b) => a.label.localeCompare(b.label));
    case "measurements":
      return (s.body?.fields ?? []).map((field) => ({
        value: field,
        label: field,
      }));
    case "saved-metric":
      return s.saved
        .filter(
          (item) =>
            item.draft.mode === "query" &&
            !item.draft.second &&
            !item.draft.groupBy,
        )
        .map((item) => ({ value: item.id, label: item.name }));
    default:
      return [];
  }
}
export function nutritionWidgetView(
  mode: "nutrition" | "remaining",
  s: Pick<WidgetSources, "day" | "today" | "nutrition" | "targets">,
): WidgetView {
  const href = "/nutrition?date=" + s.day + "&action=quick-add#today";
  const summary = s.nutrition,
    targets = s.targets,
    remaining = mode === "remaining";
  if (!summary || (remaining && !targets))
    return { note: "No intake summary available.", href };
  const totals = summary.totals,
    kcal = totals.kcal,
    target = targets?.kcal || undefined;
  const gap = kcal == null || target == null ? null : target - kcal;
  const macros = Object.entries(macroLabels).map(([key, label]) => {
    const k = key as keyof Goals;
    return { label, used: totals[k], goal: targets?.[k] };
  });
  const shared = {
    progress: gap == null ? undefined : ratio(kcal!, target!),
    // A day that is still running is always incomplete.
    note: summary.partial && s.day !== s.today ? "Partial food log" : undefined,
    href,
  };
  const fraction = (used: number | null | undefined, goal?: number) =>
    used != null && goal ? ratio(used, goal) : undefined;
  if (remaining)
    return {
      ...shared,
      value: num(gap == null ? null : Math.abs(gap)),
      unit: "kcal",
      detail:
        gap == null ? "Intake unknown" : gap < 0 ? "Over target" : "Remaining",
      companion:
        kcal != null
          ? { label: "Consumed", value: num(kcal), unit: "kcal" }
          : undefined,
      context:
        target != null ? "Daily target · " + num(target) + " kcal" : undefined,
      rows: macros.map(({ label, used, goal }) => {
        const amount = used == null || goal == null ? null : goal - used;
        return {
          label,
          value: amount == null ? "—" : num(Math.abs(amount)) + " g",
          amount: num(amount == null ? null : Math.abs(amount)),
          unit: amount == null ? undefined : "g",
          secondary:
            used == null
              ? "Not recorded"
              : amount == null
                ? undefined
                : amount < 0
                  ? "over"
                  : "left",
          fraction: fraction(used, goal),
        };
      }),
    };
  return {
    ...shared,
    value: num(gap == null ? kcal : Math.abs(gap)),
    unit:
      gap == null
        ? "kcal eaten"
        : gap < 0
          ? "kcal over target"
          : "kcal remaining",
    context:
      target == null
        ? undefined
        : (kcal == null ? "Target " : num(kcal) + " / ") +
          num(target) +
          " kcal",
    delta: gap == null ? undefined : num((kcal! / target!) * 100) + "%",
    rows: macros.map(({ label, used, goal }) => {
      const amount = num(used),
        secondary = goal
          ? "/ " + num(goal) + " g"
          : used == null
            ? undefined
            : "g";
      return {
        label,
        amount,
        secondary,
        value: secondary ? amount + " " + secondary : amount,
        fraction: fraction(used, goal),
      };
    }),
  };
}
export function widgetView(card: HomeCard, s: WidgetSources): WidgetView {
  const day = s.day;
  const href = widgetDefinition(card.type)?.href;
  const nutritionHref = "/nutrition?date=" + day + "#today";
  const addFoodHref = "/nutrition?date=" + day + "&action=quick-add#today";
  const entries = s.nutrition?.entries ?? [];
  const workout =
    s.training && card.type === "next-workout"
      ? trainingOverview(s.training, day)
      : undefined;
  const sessions = (
    ["strength", "adherence", "coverage"].includes(card.type)
      ? (s.training?.sessions ?? [])
      : []
  )
    .filter((session) => !!sessionDay(session) && sessionDay(session)! <= day)
    .sort(
      (a, b) =>
        (sessionDay(a) ?? "").localeCompare(sessionDay(b) ?? "") ||
        (a.completedAt ?? "").localeCompare(b.completedAt ?? ""),
    );
  switch (card.type) {
    case "nutrition":
    case "remaining":
      return nutritionWidgetView(card.type, s);
    case "meals":
      return {
        context: s.nutrition
          ? num(entries.length) + (entries.length === 1 ? " entry" : " entries")
          : undefined,
        rows: [...entries]
          .reverse()
          .slice(0, 4)
          .map((e) => ({
            label: e.name,
            value: e.macros.kcal == null ? "—" : num(e.macros.kcal) + " kcal",
            secondary:
              e.quantity == null
                ? undefined
                : num(e.quantity, 1) + " " + e.unit,
          })),
        note: entries.length ? undefined : "No food logged for this day.",
        href: nutritionHref,
        action: "View food log",
      };
    case "consistency": {
      const days = (s.nutritionHistory ?? []).filter(
        (d) => d.day >= dateAt(day, -6) && d.day <= day && d.count > 0,
      );
      const completed = days.filter(isCompleted);
      const target = s.targets?.kcal;
      const within =
        target != null && target > 0
          ? completed.filter(
              (d) =>
                d.totals.kcal != null &&
                Math.abs(d.totals.kcal - target) <= target * 0.1,
            ).length
          : null;
      const dates = Array.from({ length: 7 }, (_, i) => dateAt(day, -6 + i));
      return {
        value: s.nutritionHistory ? num(completed.length) + "/7" : "—",
        detail: "Complete days",
        dates,
        coverage: s.nutritionHistory
          ? [
              {
                label: "Complete",
                days: dates.map((d) => completed.some((r) => r.day === d)),
              },
            ]
          : undefined,
        rows: [
          { label: "Days logged", value: num(days.length) + "/7" },
          ...(within == null
            ? []
            : [{ label: "Within 10% of target", value: num(within) + "/7" }]),
        ],
        note: "7-day window · current calorie target",
        href,
      };
    }
    case "quick-food":
      return {
        detail: "Favorite foods",
        rows: limited((s.foods ?? []).filter((f) => f.favorite)).map((f) => ({
          label: f.name,
          value: f.typical ? num(f.typical) + " " + (f.unit ?? "g") : "",
        })),
        note: s.foods?.some((f) => f.favorite)
          ? undefined
          : "Mark foods as favorites in Nutrition.",
        href: addFoodHref,
        action: "Open quick add",
      };
    case "measurements": {
      const field = card.selection;
      const rows = sorted(s.body?.rows ?? [])
        .filter((r) => r.day <= day)
        .flatMap((r) =>
          r.values
            .filter((v) => v.field === field)
            .map((v) => ({ day: r.day, value: v.value })),
        );
      const latest = rows.at(-1),
        first = rows[0];
      return {
        value: num(latest?.value, 1),
        unit: field?.match(/\(([^)]+)\)$/)?.[1],
        detail:
          field?.replace(/\s*\([^)]+\)$/, "") ??
          "Choose a measurement in widget settings.",
        chart: rows.slice(-14).map((r) => r.value),
        chartLabels: rows.slice(-14).map((r) => shortDay(r.day)),
        context: latest ? shortDay(latest.day) : undefined,
        delta:
          latest && first && rows.length > 1
            ? signed(latest.value - first.value, 1) +
              " " +
              (field?.match(/\(([^)]+)\)$/)?.[1] ?? "")
            : undefined,
        note:
          latest && first && rows.length > 1
            ? "Since " + shortDay(first.day)
            : undefined,
        href,
      };
    }
    case "next-workout": {
      const program = s.training?.program;
      const planned = workout?.planned.find(
        (p) =>
          !workout.logged.some(
            (session) =>
              sessionLabel(session).trim().toLowerCase() ===
              p.name.trim().toLowerCase(),
          ),
      );
      const scheduledNext = program?.days.find(
        (p) => p.name === workout?.next?.name,
      );
      // Boostcamp's nextWorkout.day is a raw provider key, not an array index.
      // Its calendar date is unknown unless a real schedule is available.
      const providerMatches =
        program?.source === "boostcamp" && program.nextDay != null
          ? program.days.filter((p) => p.providerDay === program.nextDay)
          : [];
      const indexed =
        day === s.today && providerMatches.length === 1
          ? providerMatches[0]
          : undefined;
      const target = planned ?? scheduledNext ?? indexed;
      // The card title already says "Next workout"; only add timing it lacks.
      const detail = target
        ? target === planned
          ? day === s.today
            ? "Scheduled today"
            : shortDay(day)
          : target === scheduledNext && workout?.next?.day
            ? shortDay(workout.next.day)
            : undefined
        : "No upcoming workout confirmed";
      const slots = target?.slots ?? [];
      const names = exerciseNames(slots.map((slot) => slot.alias || slot.name));
      return {
        value: target?.name ?? "—",
        detail:
          [detail, target?.sets != null ? target.sets + " sets" : undefined]
            .filter(Boolean)
            .join(" · ") || undefined,
        // "+1 more" would take the line the last exercise needs.
        rows: slots.slice(0, slots.length === 7 ? 7 : 6).map((slot, i) => ({
          label: names[i],
          value: range(slot.reps),
          amount: slot.sets != null ? slot.sets + " ×" : undefined,
        })),
        totalRows: slots.length,
        href,
      };
    }
    case "strength": {
      const series = card.selection;
      const data = sessions
        .flatMap((session) =>
          session.exercises
            .filter(
              (e) =>
                e.series === series &&
                e.performance?.metric &&
                e.performance.bestSet,
            )
            .map((e) => ({
              day: sessionDay(session),
              exercise: e,
              metric: e.performance!.metric!,
              value:
                e.performance!.metric === "estimate"
                  ? e.performance!.estimate
                  : e.performance!.bestSet!.reps,
            })),
        )
        .filter((e) => e.value != null);
      const latest = data.at(-1);
      const shown = data.filter((e) => e.metric === latest?.metric).slice(-14);
      const best = latest?.exercise.performance?.bestSet;
      const estimate = latest?.metric === "estimate";
      return {
        title: latest ? exerciseNames([latest.exercise.name])[0] : undefined,
        value: num(latest?.value, 1),
        unit: latest ? (estimate ? "kg e1RM" : "reps") : undefined,
        detail: latest
          ? undefined
          : (series && "No recorded sets with a comparable result.") ||
            "Choose an exercise in widget settings.",
        chart: shown.map((e) => e.value),
        chartLabels: shown.map((e) => (e.day ? shortDay(e.day) : "")),
        delta:
          shown.length > 1
            ? signed(latest!.value! - shown[0].value!, 1) +
              (estimate ? " kg" : " reps")
            : undefined,
        context:
          shown.length > 1 && shown[0].day
            ? "since " + shortDay(shown[0].day)
            : latest?.day
              ? shortDay(latest.day)
              : undefined,
        note: best
          ? "Best set " +
            (best.load != null ? num(best.load, 1) + " kg × " : "") +
            num(best.reps)
          : undefined,
        href,
      };
    }
    case "adherence": {
      const latest = sessions.filter((session) => !!session.adherence).at(-1);
      const a = latest?.adherence;
      const names = (label: string, items: string[] | undefined) =>
        items?.length
          ? [
              {
                label,
                value: items.map((n) => exerciseNames([n])[0]).join(", "),
              },
            ]
          : [];
      return {
        title: latest ? sessionLabel(latest) : undefined,
        value: a && a.prescribed > 0 ? num(a.matched) : "—",
        unit:
          a && a.prescribed > 0
            ? "of " + num(a.prescribed) + " planned sets"
            : undefined,
        detail: latest ? undefined : "No comparable workout",
        context:
          latest && sessionDay(latest)
            ? shortDay(sessionDay(latest)!)
            : undefined,
        progress:
          a && a.prescribed > 0 ? ratio(a.matched, a.prescribed) : undefined,
        rows: a
          ? [
              ...names("Skipped", a.skipped),
              ...names("Unfinished", a.incomplete),
              ...(a.substitutions.length
                ? [
                    {
                      label: "Swapped",
                      value: a.substitutions
                        .map((swap) =>
                          exerciseNames([swap.planned, swap.recorded]).join(
                            " → ",
                          ),
                        )
                        .join(", "),
                    },
                  ]
                : []),
              ...names("Added", a.additional),
            ]
          : undefined,
        note:
          latest?.association?.provenance === "baseline"
            ? "Historical plan association is approximate."
            : undefined,
        href: latest
          ? "/training?session=" + encodeURIComponent(latest.id) + "#sessions"
          : href,
      };
    }
    case "current-place": {
      if (day !== s.today)
        return { note: "Current place is available for today only.", href };
      const report = s.places?.report,
        visit = report?.current;
      const zone = s.places?.zones.find((z) => z.id === visit?.zoneId);
      const arrival =
        visit && report
          ? visit.start < report.start
            ? new Intl.DateTimeFormat(undefined, {
                timeZone: report.timezone,
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }).format(visit.start)
            : timeLabel(visit.start, report.timezone)
          : undefined;
      return {
        value: zone?.name ?? "—",
        detail: zone ? "Current visit" : "No current zone confirmed",
        context: arrival ? "Since " + arrival : undefined,
        daySegments: report
          ? placeDay(report, s.places?.zones ?? [])
          : undefined,
        timeline: report
          ? placeHistory(report, s.places?.zones ?? [])
          : undefined,
        href,
      };
    }
    case "mobility": {
      const m = s.places?.report.mobility;
      return {
        value: num(
          m?.observedMeters == null ? null : m.observedMeters / 1000,
          1,
        ),
        unit: "km",
        detail: "Observed distance",
        rows: m
          ? [
              { label: "Travel time", value: duration(m.travelDuration) },
              { label: "Trips", value: num(m.tripCount) },
              { label: "Commute", value: duration(m.commuteDuration) },
            ]
          : undefined,
        note: "Travel intervals may include reconstruction.",
        href,
      };
    }
    case "place-time": {
      const r = s.places?.report;
      const items = (r?.byZone ?? []).map((z) => ({
        name: z.name,
        milliseconds: z.duration,
      }));
      return {
        value:
          r &&
          (r.sampleCount > 0 || r.totals.known > 0 || r.totals.movement > 0)
            ? duration(r.totals.known)
            : "—",
        detail: "Time in known zones",
        segments: distribution(items),
        note: r
          ? coveragePercent(r.totals, r.reconstructedDuration ?? 0) +
            "% observed coverage"
          : undefined,
        href,
      };
    }
    case "screen-time": {
      const r = s.digital;
      if (!r?.hasObservations)
        return {
          value: "—",
          note: "No observed activity for this day.",
          href,
        };
      const estimated = r.estimatedUnique ?? r.unique;
      const previous = (r.previousDaily ?? []).filter(
        (d) =>
          d.day < day &&
          d.day >= dateAt(day, -7) &&
          (d.deviceTime > 0 || d.afk > 0 || (d.unknown ?? 0) > 0),
      );
      const average = previous.length
        ? previous.reduce(
            (sum, d) => sum + (d.estimatedUnique ?? d.unique),
            0,
          ) / previous.length
        : undefined;
      const difference = average == null ? undefined : estimated - average;
      // A running day is compared with whole days only once it exceeds them.
      const context =
        difference == null
          ? undefined
          : day === s.today && difference < 30000
            ? "Average " + duration(average!)
            : Math.abs(difference) < 30000
              ? "About average"
              : duration(Math.abs(difference)) +
                (difference > 0 ? " above" : " below") +
                " average";
      const ranks = combinedRanks(r.categories, r.inferredCategories ?? []);
      const late = lateDesktopTime(r);
      return {
        value: duration(estimated),
        context,
        segments: distribution(ranks),
        rows: late
          ? [{ label: "After 22:00", value: duration(late) }]
          : undefined,
        note: ranks.length
          ? undefined
          : estimated > 0
            ? "No classified activity."
            : day === s.today
              ? "No activity recorded yet."
              : "No activity recorded.",
        href,
      };
    }
    case "activity-breakdown": {
      const r = s.digital,
        ranks = combinedRanks(r?.categories ?? [], r?.inferredCategories ?? []);
      const total = ranks.reduce((sum, item) => sum + item.milliseconds, 0),
        leading = ranks[0];
      return {
        value: leading ? num((leading.milliseconds / total) * 100) + "%" : "—",
        detail: leading
          ? leading.name + " · largest category"
          : "No classified activity",
        context: leading
          ? duration(leading.milliseconds) +
            " of " +
            duration(total) +
            " classified device time"
          : undefined,
        segments: distribution(ranks),
        note: ranks.length
          ? "Share of classified device time"
          : "No classified activity.",
        href,
      };
    }
    case "top-apps": {
      const r = s.digital,
        ranks = combinedRanks(r?.apps ?? [], r?.inferredApps ?? []);
      return {
        context: r?.hasObservations
          ? duration(r.estimatedUnique ?? r.unique) + " active"
          : undefined,
        rows: timeRows(ranks, true),
        note: ranks.length
          ? "Estimated device time · includes inferred intervals"
          : "No observed applications.",
        href,
      };
    }
    case "current-session": {
      const last = [...(s.digital?.lanes ?? [])]
        .filter(
          (l) =>
            (l.state === "active" || l.inferred) &&
            l.end > l.start &&
            (l.domain || l.app),
        )
        .sort((a, b) => b.end - a.end)[0];
      return {
        value: last?.domain ?? (last?.app ? digitalName(last.app) : "—"),
        detail: last ? "Latest recorded activity" : "No recorded activity",
        context: last ? (last.inferred ? "Inferred" : "Confirmed") : undefined,
        rows: last
          ? [
              {
                label: "Duration",
                value: duration(last.end - last.start),
              },
              { label: "Last seen", value: timeLabel(last.end) },
            ]
          : undefined,
        note: "Not live presence.",
        href,
      };
    }
    case "journal-quick":
      return {
        detail: "Capture a thought or daily reflection.",
        href: journalHref("calendar_day", day, day),
        action: "Write entry",
      };
    case "journal-history":
      return {
        context: s.journal
          ? num(s.journal.length) +
            (s.journal.length === 10 ? "+" : "") +
            " recent"
          : undefined,
        rows: limited(s.journal ?? []).map((e) => ({
          label: e.title || "Untitled entry",
          value: shortDay(e.effectiveDay),
          secondary: e.body?.trim().replace(/\s+/g, " ").slice(0, 110),
        })),
        note: s.journal?.length ? undefined : "No recent entries.",
        href,
        action: "Open journal",
      };
    case "insight": {
      const item = rankedInsight(s.insight);
      const rho = item?.spearman;
      if (!item || rho == null) return { href };
      const size = Math.abs(rho);
      return {
        value:
          item.label +
          (size < 0.1
            ? " barely move together."
            : rho > 0
              ? " tend to rise together."
              : " tend to move in opposite directions."),
        context:
          (size < 0.3 ? "Weak" : size < 0.5 ? "Moderate" : "Strong") +
          " link over " +
          num(item.pairedSamples) +
          (item.grain === "day"
            ? " days"
            : item.grain === "week"
              ? " weeks"
              : " sessions") +
          ". This shows a pattern, not a cause.",
        href,
      };
    }
    case "saved-metric": {
      const saved = s.saved.find((q) => q.id === card.selection);
      const result = card.selection
        ? s.savedMetrics?.[card.selection]
        : undefined;
      const points = result?.items.map((r) => r.points[0]?.value ?? null) ?? [];
      const latest = result?.items
        .filter((r) => r.points[0]?.value != null)
        .at(-1);
      return {
        value: num(latest?.points[0]?.value, 2),
        unit: result?.metrics[0]?.unit,
        detail: saved?.name ?? "Choose a saved time series in widget settings.",
        chart: points,
        chartLabels: result?.items.map((r) => r.day),
        failure: result === null ? "Saved query could not run." : undefined,
        note: latest
          ? latest.day + " · " + result?.grain + " · saved date range"
          : saved
            ? "No observed value on the latest page."
            : undefined,
        href,
      };
    }
    case "coverage": {
      const start = dateAt(day, -6),
        inside = (d: string | null) => !!d && d >= start && d <= day;
      const coverage: NonNullable<WidgetView["coverage"]> = [];
      const dates = Array.from({ length: 7 }, (_, i) => dateAt(start, i));
      const add = (label: string, days: string[]) => {
        const seen = new Set(days);
        coverage.push({ label, days: dates.map((d) => seen.has(d)) });
      };
      if (s.nutritionHistory)
        add(
          "Nutrition",
          s.nutritionHistory
            .filter((d) => inside(d.day) && isCompleted(d))
            .map((d) => d.day),
        );
      if (s.measurements)
        add(
          "Weight",
          s.measurements.filter((d) => inside(d.day)).map((d) => d.day),
        );
      if (s.activity)
        add(
          "Movement",
          s.activity
            .filter((d) => inside(d.day) && completeDay(d))
            .map((d) => d.day),
        );
      if (s.training)
        add(
          "Training",
          sessions
            .filter((d) => inside(sessionDay(d)))
            .map((d) => sessionDay(d)!),
        );
      if (s.placesCoverage) add("Places", s.placesCoverage);
      if (s.digitalCoverage) add("Digital", s.digitalCoverage);
      if (s.journalCoverage) add("Journal", s.journalCoverage);
      return {
        context: "Last 7 days",
        dates,
        coverage,
        note: "Blank = no qualifying record · Journal limited to 30 entries",
        href,
      };
    }
    case "milestones": {
      const items = (s.milestones?.milestones ?? [])
        .filter((m) => m.total > m.achieved)
        .sort((a, b) => a.deadline.localeCompare(b.deadline));
      const first = items[0];
      return {
        context: first ? daysLabel(first.remainingDays) : undefined,
        rows: limited(items).map((m) => {
          const goals = (s.milestones?.goals ?? []).filter(
            (g) => g.milestone === m.id,
          );
          const known = goals.filter((g) => g.achievedAt || g.progress != null);
          const progress = known.length
            ? known.reduce(
                (sum, g) => sum + (g.achievedAt ? 1 : ratio(g.progress!, 100)),
                0,
              ) / known.length
            : undefined;
          return {
            label: m.name,
            value: m.achieved + "/" + m.total + " goals",
            secondary:
              daysLabel(m.remainingDays) +
              (progress != null
                ? " · " +
                  num(progress * 100) +
                  "% progress · " +
                  known.length +
                  "/" +
                  m.total +
                  " measured"
                : ""),
            fraction: progress,
            href: "/goals",
          };
        }),
        note: first ? undefined : "No open milestone",
        href,
      };
    }
    default:
      return { href };
  }
}
