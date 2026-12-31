import { calendarFor, defaultTimezone } from "../../shared/calendar.js";
import type { StoredPlan } from "./boostcamp-program.js";
import {
  associateProgram,
  assignPrescriptions,
  belowPrescription,
  type ProgramContext,
} from "./program-association.js";
import { normalize } from "./names.js";

export type TrainingSlot = {
  id: string;
  name: string;
  alias: string;
  day: string;
  weekday: string;
  order: number | null;
  sets: number | null;
  reps: readonly [number | null, number | null];
  rir: readonly [number | null, number | null];
  muscle: string;
  perSide: boolean;
  technique: boolean;
  note: string;
  version: string;
  providerExerciseId?: string;
  alternatives?: string[];
  prescriptions?: {
    target: number | null;
    targetMin: number | null;
    targetMax: number | null;
    targetType: string;
    targetUnit: string;
    intensity: (number | null)[];
    intensityUnit: string;
    source: string;
    from: string;
  }[];
};
export type Mode =
  | "barbell"
  | "dumbbell"
  | "equipment"
  | "bodyweight"
  | "weighted"
  | "assisted"
  | "logged";
export type TrainingSet = {
  id: string;
  pageId: string;
  session: string;
  exercise: string;
  series: string;
  names: string[];
  workoutAnchor: string;
  exerciseSourceId: string;
  setSourceId: string;
  setSignature: unknown;
  startedAt: string | null;
  completedAt: string | null;
  day: string | null;
  durationSeconds: number | null;
  split: string;
  title: string;
  program: string;
  exerciseOrder: number | null;
  order: number | null;
  load: number | null;
  reps: number | null;
  rir: number | null;
  setType: string | null;
  note: string;
  mode: Mode;
  perSide: boolean;
  programContext?: ProgramContext | null;
};

function groupBy<K, T>(items: Iterable<T>, key: (value: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}
const weekdays = [
  "montag",
  "dienstag",
  "mittwoch",
  "donnerstag",
  "freitag",
  "samstag",
  "sonntag",
];

export function programFrom(slots: TrainingSlot[]) {
  const days = [...groupBy(slots, (slot) => slot.day)]
    .map(([name, exercises]) => ({
      name,
      weekday: exercises[0].weekday,
      sets: exercises.every((slot) => slot.sets !== null)
        ? exercises.reduce((sum, slot) => sum + slot.sets!, 0)
        : null,
      slots: exercises.sort(
        (a, b) =>
          (a.order ?? Infinity) - (b.order ?? Infinity) ||
          a.name.localeCompare(b.name),
      ),
    }))
    .sort((a, b) => {
      const rank = (value: string) =>
        weekdays.indexOf(normalize(value)) + 1 || 8;
      return rank(a.weekday) - rank(b.weekday) || a.name.localeCompare(b.name);
    });
  const versions = [
    ...new Set(slots.map((slot) => slot.version).filter(Boolean)),
  ].sort();
  return {
    days,
    versions,
    omitted: 0,
    sets:
      days.length && days.every((day) => day.sets !== null)
        ? days.reduce((sum, day) => sum + day.sets!, 0)
        : null,
  };
}

type Program = ReturnType<typeof programFrom>;
type Slot = Program["days"][number]["slots"][number];
const matches = (slot: Slot, names: string[]) =>
  names.some(
    (name) =>
      name && [normalize(slot.name), normalize(slot.alias)].includes(name),
  );

function unanimous(values: (string | null)[]) {
  const unique = [...new Set(values.filter(Boolean))];
  return unique.length === 1 ? unique[0] : null;
}

export function sessionsFrom(
  rows: TrainingSet[],
  program: Program,
  versions: StoredPlan[] = [],
  timezone = defaultTimezone,
) {
  const calendar = calendarFor(timezone);
  const sessions = [...groupBy(rows, (row) => row.session)]
    .map(([id, rows]) => {
      const groups = [...groupBy(rows, (row) => row.series)];
      const sourceSetKey = (row: TrainingSet) =>
        row.exerciseSourceId && row.setSourceId
          ? JSON.stringify([row.exerciseSourceId, row.setSourceId])
          : "";
      const sourceCounts = new Map<string, number>();
      for (const row of rows) {
        const key = sourceSetKey(row);
        if (key) sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
      }
      const mediaIdentity = (row: TrainingSet) =>
        sourceCounts.get(sourceSetKey(row)) === 1
          ? JSON.stringify([
              row.workoutAnchor,
              row.exerciseSourceId,
              row.setSourceId,
            ])
          : JSON.stringify([
              row.workoutAnchor,
              row.exerciseSourceId,
              row.setSourceId,
              row.setSignature,
            ]);

      const rawDay = unanimous(rows.map((row) => row.split));
      const titleDay = unanimous(
        rows.map(
          (row) =>
            program.days.find(
              (day) => normalize(day.name) === normalize(row.title),
            )?.name ?? null,
        ),
      );
      const scores = program.days
        .map((day) => ({
          day,
          matched: groups.filter(([, sets]) =>
            day.slots.some((slot) => matches(slot, sets[0].names)),
          ).length,
        }))
        .sort((a, b) => b.matched - a.matched);
      const best = scores[0];
      const inferred =
        best &&
        best.matched >= 3 &&
        best.matched / groups.length >= 0.7 &&
        best.matched - (scores[1]?.matched ?? 0) >= 2
          ? best.day.name
          : null;
      const conflicts =
        new Set(rows.map((row) => row.split).filter(Boolean)).size > 1;
      const { association, slots } = associateProgram(
        rows[0],
        groups.map(([, sets]) => sets[0].exerciseSourceId),
        versions,
        calendar,
      );
      const { assignments, used, ambiguous } = assignPrescriptions(
        slots,
        groups.map(([, sets]) => sets[0].exerciseSourceId),
      );
      const split =
        association.split ??
        (versions.length || conflicts ? null : rawDay || titleDay || inferred);
      const day = unanimous(rows.map((row) => row.day));
      const startedAt = unanimous(rows.map((row) => row.startedAt));
      const completedAt = unanimous(rows.map((row) => row.completedAt));
      const durations = [
        ...new Set(
          rows
            .map((row) => row.durationSeconds)
            .filter((value) => value !== null),
        ),
      ];
      const durationSeconds = durations.length === 1 ? durations[0] : null;
      const current = program.days.find((planDay) => planDay.name === split);
      const exercises = groups.map(([series, sets], index) => {
        const first = sets[0];
        const candidates = versions.length
          ? []
          : (current?.slots.filter((slot) => matches(slot, first.names)) ?? []);
        const candidate = candidates[0];
        const target =
          candidates.length === 1 &&
          day &&
          /^\d{4}-\d{2}-\d{2}$/.test(candidate.version) &&
          day >= candidate.version
            ? candidate
            : null;
        const recorded = [...new Set(sets.map((row) => row.exerciseOrder))];
        return {
          recordedOrder: recorded.length === 1 ? recorded[0] : null,
          planOrder: candidates.length === 1 ? candidate.order : null,
          series,
          mediaExerciseId: first.exerciseSourceId
            ? JSON.stringify([
                first.exerciseSourceId,
                first.mode,
                first.perSide,
              ])
            : null,
          aliases: first.names,
          name: first.exercise,
          mode: first.mode,
          perSide: first.perSide,
          target: assignments[index]?.slot ?? target,
          substitution: assignments[index]?.substitution ?? false,
          sets: sets
            .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
            .map((row) => ({
              id: row.id,
              pageId: row.pageId,
              mediaIdentity: mediaIdentity(row),
              order: row.order,
              load: row.load,
              reps: row.reps,
              setType: row.setType,
              rir: row.rir,
              note: row.note,
            })),
        };
      });
      const orderSource = exercises.every(
        (exercise) => exercise.recordedOrder !== null,
      )
        ? "boostcamp"
        : exercises.some((exercise) => exercise.planOrder !== null)
          ? "program"
          : "alphabetical";
      exercises.sort((a, b) => {
        const rank = (exercise: typeof a) =>
          exercise.recordedOrder ?? exercise.planOrder;
        return (
          (rank(a) ?? Infinity) - (rank(b) ?? Infinity) ||
          a.name.localeCompare(b.name)
        );
      });
      const unmatched = slots.filter(
        (slot) => !used.has(slot.id) && !ambiguous.has(slot.id),
      );
      const adherence = slots.length
        ? {
            prescribed: slots.reduce((sum, slot) => sum + (slot.sets ?? 0), 0),
            matched: exercises.reduce(
              (sum, exercise) =>
                sum +
                Math.min(
                  exercise.target?.sets ?? 0,
                  exercise.sets.filter((set) => set.setType !== "warmup")
                    .length,
                ),
              0,
            ),
            incomplete: exercises
              .filter(
                (exercise) =>
                  exercise.target &&
                  belowPrescription(
                    exercise.target,
                    exercise.sets.filter((set) => set.setType !== "warmup"),
                  ),
              )
              .map((exercise) => exercise.target!.name),
            skipped: unmatched.map((slot) => slot.name),
            additional: exercises
              .filter((exercise) => !exercise.target)
              .map((exercise) => exercise.name),
            substitutions: exercises
              .filter((exercise) => exercise.substitution)
              .map((exercise) => ({
                planned: exercise.target!.name,
                recorded: exercise.name,
              })),
            ambiguous: ambiguous.size,
          }
        : null;
      return {
        id,
        mediaSessionId: unanimous(rows.map((row) => row.workoutAnchor)),
        day,
        orderSource,
        startedAt,
        completedAt,
        durationSeconds,
        split,
        inferred:
          association.identity === "exercise" ||
          (!!split && !versions.length && !rawDay && !titleDay),
        association,
        adherence,
        title: unanimous(rows.map((row) => row.title)),
        program: unanimous(rows.map((row) => row.program)),
        count: rows.length,
        exercises,
      };
    })
    .sort((a, b) =>
      (b.startedAt ?? b.completedAt ?? b.day ?? "").localeCompare(
        a.startedAt ?? a.completedAt ?? a.day ?? "",
      ),
    );
  return { sessions, omitted: 0 };
}
