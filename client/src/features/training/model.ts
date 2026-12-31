import { accountTimezone, calendarDay } from "../../shared/calendar.ts";
import { epley } from "../../../../server/src/domains/training/strength.ts";
type Range = readonly [number | null, number | null];
export interface Slot {
  id: string;
  name: string;
  alias: string;
  sets: number | null;
  reps: Range;
  rir: Range;
  muscle: string;
  perSide: boolean;
  technique: boolean;
  note: string;
  version: string;
  providerExerciseId?: string;
  prescriptions?: {
    target: number | null;
    targetMin: number | null;
    targetMax: number | null;
    targetType: string;
    targetUnit: string;
    intensity?: (number | null)[];
    intensityUnit?: string;
  }[];
}
type Mode =
  | "barbell"
  | "dumbbell"
  | "equipment"
  | "bodyweight"
  | "weighted"
  | "assisted"
  | "logged";
export interface SetEntry {
  id: string;
  pageId?: string;
  mediaIdentity?: string;
  order: number | null;
  load: number | null;
  reps: number | null;
  rir: number | null;
  note: string;
  setType?: "working" | "warmup" | null;
  estimate?: number | null;
  previous?: { load: number | null; reps: number | null } | null;
}
export interface Exercise {
  series: string;
  mediaExerciseId?: string | null;
  name: string;
  mode: Mode;
  perSide: boolean;
  target: Slot | null;
  substitution?: boolean;
  performance?: {
    metric: "estimate" | "reps" | null;
    bestSet: Pick<SetEntry, "load" | "reps" | "rir"> | null;
    estimate: number | null;
    volume: number | null;
    previous: { id: string; day: string | null; value: number } | null;
    change: number | null;
    changePercent: number | null;
    personalRecord: boolean;
  };
  sets: SetEntry[];
}
export interface Session {
  id: string;
  mediaSessionId?: string | null;
  day: string | null;
  startedAt: string | null;
  completedAt: string | null;
  split: string | null;
  inferred: boolean;
  title: string | null;
  program: string | null;
  orderSource?: "boostcamp" | "program" | "alphabetical";
  durationSeconds?: number | null;
  count: number;
  association?: {
    provenance: "baseline" | "observed" | "verified" | "unknown";
    version: string | null;
    week: number | null;
    day: number | null;
  };
  adherence?: {
    prescribed: number;
    matched: number;
    incomplete: string[];
    skipped: string[];
    additional: string[];
    substitutions: { planned: string; recorded: string }[];
    ambiguous: number;
  } | null;
  exercises: Exercise[];
}
export interface Analytics {
  program: {
    source?: "boostcamp" | "legacy";
    title?: string;
    version?: string;
    versionCount?: number;
    currentWeek?: number;
    nextDay?: number;
    weeks?: number;
    checkedAt?: string;
    days: {
      name: string;
      weekday: string;
      /** Raw provider position, which may be zero-based or nonconsecutive. */
      providerDay?: number;
      providerWorkoutId?: string;
      sets: number | null;
      slots: Slot[];
    }[];
    versions: string[];
    sets: number | null;
    omitted: number;
  };
  sessions: Session[];
  omitted: number;
}
export interface History {
  id: string;
  name: string;
  mode: Mode;
  perSide: boolean;
  entries: { session: Session; sets: SetEntry[] }[];
}
export type Metric = "load" | "reps" | "estimate" | "sets" | "volume";
export interface Point {
  date: string;
  value: number;
  detail: string;
}

const date = (stamp: string) =>
  new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(stamp) ? "UTC" : accountTimezone.value,
  }).format(new Date(stamp));
export function periodStart(days: number) {
  const today = Date.parse(calendarDay());
  return new Date(today - (days - 1) * 86_400_000).toISOString().slice(0, 10);
}
export const sessionDay = (session: Session) =>
  session.day ||
  (session.completedAt ? calendarDay(new Date(session.completedAt)) : null);
const time = (stamp: string) =>
  new Intl.DateTimeFormat(undefined, {
    timeStyle: "short",
    timeZone: accountTimezone.value,
  }).format(new Date(stamp));
export const number = (value: number | null | undefined) =>
  value == null
    ? "—"
    : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
export const dateLabel = (stamp: string | null) =>
  stamp ? date(stamp) : "Date unavailable";
export const sessionLabel = (session: Session) =>
  session.split || session.title || "Unclassified workout";

export function sessionPlanLabel(session: Session) {
  const { week, day, version, provenance } = session.association ?? {};
  const position = week ? `Week ${week}${day ? `, Day ${day}` : ""}` : null;
  return [
    session.program,
    position ?? (session.title !== session.split ? session.title : null),
    version && (provenance === "baseline" ? `${version} baseline` : version),
  ]
    .filter(Boolean)
    .join(" · ");
}
export const range = ([min, max]: Range) =>
  min === max
    ? number(min)
    : min === null
      ? `≤ ${max}`
      : max === null
        ? `≥ ${min}`
        : `${min}–${max}`;
export const loadType = (mode: Mode) =>
  ({
    barbell: "Barbell total",
    dumbbell: "Per dumbbell",
    equipment: "Machine or cable load",
    bodyweight: "Bodyweight",
    weighted: "Added weight",
    assisted: "Assistance",
    logged: "Recorded load",
  })[mode];

export function sessionTime(session: Session) {
  const stamp = session.startedAt ?? session.completedAt;
  if (!stamp) return dateLabel(session.day);
  return `${dateLabel(stamp)} · ${session.startedAt ? "Started" : "Completed"} ${time(stamp)}`;
}

export function durationLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const value = Math.round(seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const remainder = value % 60;
  return [
    hours ? `${hours}h` : "",
    minutes ? `${minutes}m` : "",
    remainder ? `${remainder}s` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function exerciseHistory(sessions: Session[]) {
  const result = new Map<string, History>();
  for (const session of sessions)
    for (const exercise of session.exercises) {
      const { series, name, mode, perSide, sets } = exercise;
      const history = result.get(series) ?? {
        id: series,
        name,
        mode,
        perSide,
        entries: [],
      };
      history.entries.push({ session, sets });
      result.set(series, history);
    }
  return [...result.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

function numberedSets(sets: SetEntry[]) {
  const byNumber = new Map<number, SetEntry | null>();
  for (const set of sets) {
    if (set.order === null || !Number.isSafeInteger(set.order) || set.order < 1)
      continue;
    byNumber.set(set.order, byNumber.has(set.order) ? null : set);
  }
  return byNumber;
}

function compareSets(
  current: SetEntry,
  previous: SetEntry,
  mode: Mode,
  strategy: "volume" | "strength",
) {
  if (
    current.reps === null ||
    previous.reps === null ||
    !Number.isSafeInteger(current.reps) ||
    !Number.isSafeInteger(previous.reps) ||
    current.reps < 1 ||
    previous.reps < 1
  )
    return null;

  const knownEffort = current.rir != null && previous.rir != null;
  if (strategy === "strength" && knownEffort && current.rir !== previous.rir)
    return null;
  const repChange = (current.reps - previous.reps) / previous.reps;
  if (mode === "bodyweight") return { change: repChange, metric: "reps" };

  if (
    current.load === null ||
    previous.load === null ||
    !Number.isFinite(current.load) ||
    !Number.isFinite(previous.load) ||
    current.load <= 0 ||
    previous.load <= 0
  )
    return null;
  if (mode === "assisted") {
    if (current.load === previous.load)
      return { change: repChange, metric: "reps at the same assistance" };
    if (current.reps === previous.reps) {
      return {
        change: (previous.load - current.load) / previous.load,
        metric: "less assistance",
      };
    }
    return null;
  }

  if (strategy === "strength") {
    if (
      mode === "barbell" &&
      knownEffort &&
      current.reps <= 10 &&
      previous.reps <= 10
    ) {
      const before = epley(previous.load, previous.reps);
      return {
        change: (epley(current.load, current.reps) - before) / before,
        metric: "est. 1RM",
      };
    }
    if (current.reps === previous.reps)
      return {
        change: (current.load - previous.load) / previous.load,
        metric: "load at same reps",
      };
    if (current.load === previous.load)
      return { change: repChange, metric: "reps at same load" };
    return null;
  }

  const prior = previous.load * previous.reps;
  return {
    change: (current.load * current.reps - prior) / prior,
    metric: "load × reps",
  };
}

export interface SetComparison {
  history: History;
  order: number;
  current: SetEntry;
  previous: SetEntry;
  previousSession: Session;
  change: number;
  metric: string;
}

/**
 * The most improved set of an exercise's latest workout against the same set
 * the time before. Load × reps only counts when no set matches in reps, load
 * or effort.
 */
export function latestComparison(history: History): SetComparison | null {
  const latest = history.entries[0]?.session;
  const prior = history.entries.find(
    ({ session }) => session.id !== latest?.id,
  );
  if (!latest || !prior) return null;

  const previousSets = numberedSets(prior.sets);
  const matched = history.entries
    .filter(({ session }) => session.id === latest.id)
    .flatMap(({ sets }) => [...numberedSets(sets)])
    .flatMap(([order, current]) => {
      const previous = previousSets.get(order);
      return current &&
        previous &&
        current.setType !== "warmup" &&
        previous.setType !== "warmup"
        ? [{ order, current, previous }]
        : [];
    });
  for (const strategy of ["strength", "volume"] as const) {
    const [best] = matched
      .flatMap((sets) => {
        const result = compareSets(
          sets.current,
          sets.previous,
          history.mode,
          strategy,
        );
        return result ? [{ ...sets, ...result }] : [];
      })
      // Equal gains can differ by rounding noise; the earlier set then leads.
      .sort((a, b) => Number((b.change - a.change).toFixed(9)));
    if (best) return { history, previousSession: prior.session, ...best };
  }
  return null;
}

/** Exercises of the latest workout that improved, strongest first. */
export function latestImprovements(sessions: Session[], histories: History[]) {
  const comparisons = histories
    .filter(({ entries }) => entries[0]?.session.id === sessions[0]?.id)
    .flatMap((history) => latestComparison(history) ?? []);
  return {
    improvements: comparisons
      .filter(({ change }) => change > 0)
      .sort((a, b) => b.change - a.change),
    compared: comparisons.length > 0,
  };
}

export function setLabel(set: Pick<SetEntry, "load">, mode: Mode) {
  if (mode === "bodyweight" && (set.load === null || set.load === 0))
    return "Bodyweight";
  if (set.load === null) return "—";
  return `${mode === "weighted" ? "+" : ""}${number(set.load)} kg${mode === "dumbbell" ? " / hand" : mode === "assisted" ? " assist" : ""}`;
}

export function eligible(history: History): Metric[] {
  const metrics: Metric[] = [];
  if (
    history.mode !== "bodyweight" &&
    history.entries.some((entry) =>
      entry.sets.some((set) => set.load !== null && set.load > 0),
    )
  )
    metrics.push("load");
  if (
    history.entries.some((entry) =>
      entry.sets.some(
        (set) =>
          set.reps !== null &&
          set.reps > 0 &&
          (history.mode !== "assisted" || (set.load !== null && set.load > 0)),
      ),
    )
  )
    metrics.push("reps");
  if (
    history.mode === "barbell" &&
    history.entries.some((entry) =>
      entry.sets.some((set) => valueFor(set, "estimate") !== null),
    )
  )
    metrics.push("estimate");
  if (history.entries.some((entry) => entry.sets.length)) metrics.push("sets");
  if (
    ["barbell", "dumbbell"].includes(history.mode) &&
    history.entries.some((entry) => volume(entry.sets) !== null)
  )
    metrics.push("volume");
  return metrics;
}
export const metricLabel = (mode: Mode, metric: Metric) =>
  metric === "estimate"
    ? "Estimated 1RM"
    : metric === "sets"
      ? "Working sets per session"
      : metric === "volume"
        ? "Load × reps per session"
        : metric === "reps"
          ? "Most reps per set"
          : mode === "assisted"
            ? "Lowest logged assistance"
            : "Heaviest logged set";
export const metricUnit = (metric: Metric) =>
  metric === "reps"
    ? "reps"
    : metric === "sets"
      ? "sets"
      : metric === "volume"
        ? "kg·reps"
        : "kg";

function volume(sets: SetEntry[]) {
  if (
    !sets.length ||
    sets.some(
      (set) => set.load === null || set.load <= 0 || !set.reps || set.reps < 1,
    )
  )
    return null;
  return sets.reduce((sum, set) => sum + set.load! * set.reps!, 0);
}

export function referenceValues(history: History, field: "reps" | "load") {
  const frequency = new Map<number, number>();
  for (const entry of history.entries) {
    for (const value of new Set(entry.sets.map((set) => set[field]))) {
      if (value !== null && value > 0)
        frequency.set(value, (frequency.get(value) ?? 0) + 1);
    }
  }
  return [...frequency.keys()].sort(
    (a, b) => frequency.get(b)! - frequency.get(a)! || b - a,
  );
}

export function bestPoint(points: Point[], lower = false) {
  return points.reduce<Point | undefined>(
    (best, point) =>
      !best || (lower ? point.value <= best.value : point.value >= best.value)
        ? point
        : best,
    undefined,
  );
}

export function targetLabel(slot: Slot) {
  const effort = slot.rir.some((value) => value !== null)
    ? range(slot.rir) + " RIR"
    : slot.technique
      ? "Technique focus"
      : "";
  return [
    `${number(slot.sets)} × ${range(slot.reps)}${slot.perSide ? " / side" : ""}`,
    effort,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Only navigate when a planned exercise resolves to one recorded series. */
export function programSlotSeries(slot: Slot, sessions: Session[]) {
  const recorded = sessions.flatMap((session) => session.exercises);
  const names = new Set(
    [slot.name, slot.alias]
      .filter(Boolean)
      .map((name) => name.trim().toLowerCase()),
  );
  const providerId = (exercise: Exercise) => {
    if (exercise.target?.providerExerciseId && !exercise.substitution)
      return exercise.target.providerExerciseId;
    try {
      const parsed = JSON.parse(exercise.mediaExerciseId ?? "null");
      return Array.isArray(parsed) && typeof parsed[0] === "string"
        ? parsed[0]
        : null;
    } catch {
      return null;
    }
  };
  const exact = new Set(
    recorded
      .filter((exercise) =>
        slot.providerExerciseId
          ? providerId(exercise) === slot.providerExerciseId
          : !exercise.substitution &&
            (exercise.target?.id === slot.id ||
              names.has(exercise.name.trim().toLowerCase())),
      )
      .map((exercise) => exercise.series),
  );
  return exact.size === 1 ? [...exact][0] : undefined;
}

/** Preserve varying prescriptions instead of displaying an unknown aggregate range. */
export function programTargetLabel(slot: Slot) {
  if (!slot.prescriptions?.length) return targetLabel(slot);
  const labels = slot.prescriptions.map((set) => {
    const repUnits = ["rep", "reps", "reps_range", "repetition", "repetitions"];
    const isReps = [set.targetType, set.targetUnit].some((unit) =>
      repUnits.includes(unit.toLowerCase()),
    );
    const target = range([
      set.targetMin ?? set.target,
      set.targetMax ?? set.target,
    ]);
    const unit = set.targetUnit || set.targetType;
    const effort = set.intensity ?? [];
    const effortUnit = (set.intensityUnit ?? "")
      .replace(/_range$/i, "")
      .toUpperCase();
    const [min, max = min] = effort;
    const validEffort =
      min != null && max != null && min <= max && max <= 10 && min >= 0;
    const effortLabel =
      validEffort && effortUnit === "RPE" && min > 0
        ? range([10 - max, 10 - min]) + " RIR"
        : validEffort && effortUnit === "RIR"
          ? range([min, max]) + " RIR"
          : min != null && effortUnit
            ? range([min, max ?? min]) + " " + effortUnit
            : "";
    // Boostcamp can supply a time unit on a repetition target. The rep type
    // takes precedence, matching the server's normalized prescription.
    return [target + (unit && !isReps ? " " + unit : ""), effortLabel]
      .filter(Boolean)
      .join(" · ");
  });
  const groups: { label: string; count: number }[] = [];
  for (const label of labels) {
    const last = groups.at(-1);
    if (last?.label === label) last.count++;
    else groups.push({ label, count: 1 });
  }
  return groups.map((group) => `${group.count} × ${group.label}`).join("; ");
}

export function programNote(slot: Slot) {
  return (slot.note ?? "")
    .split(/(?<=[.!?])\s+|\n/)
    .filter(
      (line) => !/^gewicht (?:pro|je) kurzhantel[.!]?$/i.test(line.trim()),
    )
    .join(" ")
    .trim();
}

function valueFor(set: SetEntry, metric: Metric) {
  if (metric === "reps") return set.reps && set.reps > 0 ? set.reps : null;
  if (set.load === null || set.load <= 0) return null;
  if (metric === "load") return set.load;
  if (!set.reps || !Number.isInteger(set.reps) || set.reps > 10 || set.reps < 1)
    return null;
  return set.reps === 1
    ? set.load
    : Math.round(epley(set.load, set.reps) * 10) / 10;
}

export function progression(
  history: History,
  metric: Metric,
  reference?: number,
) {
  const points: Point[] = [];
  if (!eligible(history).includes(metric)) return points;
  const lower = metric === "load" && history.mode === "assisted";
  for (const { session, sets } of history.entries) {
    const date = session.startedAt ?? session.day ?? session.completedAt;
    if (!date) continue;
    if (metric === "sets" || metric === "volume") {
      const value = metric === "sets" ? sets.length : volume(sets);
      if (value !== null)
        points.push({ date, value, detail: `${sets.length} logged sets` });
      continue;
    }
    let point: Point | undefined;
    let bestReps = 0;
    for (const set of sets) {
      if (
        reference !== undefined &&
        (metric === "load" ? set.reps : set.load) !== reference
      )
        continue;
      const value = valueFor(set, metric);
      if (value === null) continue;
      const improves =
        !point || (lower ? value < point.value : value > point.value);
      const betterTie = value === point?.value && (set.reps ?? 0) > bestReps;
      if (!improves && !betterTie) continue;
      bestReps = set.reps ?? 0;
      const load = setLabel(set, history.mode);
      const reps = `${number(set.reps)} reps`;
      const detail =
        set.reps === null
          ? load
          : history.mode === "bodyweight"
            ? reps
            : `${load} × ${reps}`;
      point = { date, value, detail };
    }
    if (point) points.push(point);
  }
  return points.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}
