import type { sessionsFrom, Mode } from "./model.js";
import { epley } from "./strength.js";

type Session = ReturnType<typeof sessionsFrom>["sessions"][number];
type Exercise = Session["exercises"][number];
type Set = Exercise["sets"][number];

export const loadedModes = new Set<Mode>([
  "barbell",
  "dumbbell",
  "equipment",
  "weighted",
]);
export function estimateSet(
  mode: Mode,
  set: Pick<Set, "setType" | "load" | "reps">,
) {
  return set.setType !== "warmup" &&
    loadedModes.has(mode) &&
    set.load !== null &&
    set.load > 0 &&
    set.reps !== null &&
    Number.isInteger(set.reps) &&
    set.reps >= 1 &&
    set.reps <= 30
    ? epley(set.load, set.reps)
    : null;
}

export function recordedSetVolume(mode: Mode, set: Set) {
  return set.setType !== "warmup" &&
    loadedModes.has(mode) &&
    set.load !== null &&
    set.load >= 0 &&
    set.reps !== null &&
    set.reps > 0
    ? set.load * set.reps
    : null;
}

function measurement(exercise: Exercise) {
  const working = exercise.sets.filter((set) => set.setType !== "warmup");
  const metric = loadedModes.has(exercise.mode)
    ? "estimate"
    : exercise.mode === "bodyweight"
      ? "reps"
      : null;
  let value: number | null = null;
  let best: Set | null = null;
  for (const set of working) {
    const score =
      metric === "estimate"
        ? estimateSet(exercise.mode, set)
        : metric === "reps"
          ? set.reps
          : null;
    if (score !== null && (value === null || score > value)) {
      value = score;
      best = set;
    }
  }
  // An unestimated load remains visible without inventing a strength measurement.
  best ??=
    working.reduce<Set | null>(
      (prior, set) =>
        (set.load ?? -Infinity) > (prior?.load ?? -Infinity) ? set : prior,
      null,
    ) ??
    working.find((set) => set.reps !== null) ??
    null;
  const volumes = working.flatMap(
    (set) => recordedSetVolume(exercise.mode, set) ?? [],
  );
  return {
    metric,
    value,
    bestSet: best ? { load: best.load, reps: best.reps, rir: best.rir } : null,
    estimate: metric === "estimate" ? value : null,
    volume: volumes.length
      ? volumes.reduce((sum, load) => sum + load, 0)
      : null,
  };
}

export function withWorkoutPerformance(sessions: Session[]) {
  const previous = new Map<
    string,
    {
      session: Session;
      exercise: Exercise;
      value: number;
      best: number;
    }
  >();
  return [...sessions]
    .reverse()
    .map((session) => ({
      ...session,
      exercises: session.exercises.map((exercise) => {
        const current = measurement(exercise);
        const prior = previous.get(exercise.series);
        const matched = current.value !== null && prior ? prior : undefined;
        const change =
          current.value !== null && matched
            ? current.value - matched.value
            : null;
        const personalRecord =
          current.value !== null && !!matched && current.value > matched.best;
        if (current.value !== null)
          previous.set(exercise.series, {
            session,
            exercise,
            value: current.value,
            best: Math.max(current.value, prior?.best ?? 0),
          });
        return {
          ...exercise,
          performance: {
            ...current,
            personalRecord,
            change,
            changePercent:
              change !== null && matched && matched.value > 0
                ? (change / matched.value) * 100
                : null,
            previous: matched
              ? {
                  id: matched.session.id,
                  day: matched.session.day,
                  value: matched.value,
                }
              : null,
          },
          sets: exercise.sets.map((set) => {
            const comparison =
              set.order === null
                ? null
                : matched?.exercise.sets.find(
                    (other) =>
                      other.order === set.order &&
                      (other.setType === "warmup") ===
                        (set.setType === "warmup"),
                  );
            return {
              ...set,
              estimate: estimateSet(exercise.mode, set),
              previous: comparison
                ? { load: comparison.load, reps: comparison.reps }
                : null,
            };
          }),
        };
      }),
    }))
    .reverse();
}
