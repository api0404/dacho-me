import { calendarFor, defaultTimezone } from "../../shared/calendar.js";
import { workoutSlots, type StoredPlan } from "./boostcamp-program.js";
import type { TrainingSet, TrainingSlot } from "./model.js";
import { normalize } from "./names.js";

export type ProgramContext = {
  programId: string | null;
  enrollmentId: string | null;
  week: number | null;
  day: number | null;
};

const weekDay = /^week\s+(\d+)\s*[·,:–—-]\s*day\s+(\d+)$/i;

export function associateProgram(
  row: TrainingSet,
  exerciseIds: string[],
  versions: StoredPlan[],
  { dayAt } = calendarFor(defaultTimezone),
) {
  const unknown = {
    provenance: "unknown" as const,
    identity: "unknown" as const,
    version: null,
    programId: null,
    week: null,
    day: null,
    split: null,
  };
  const context = row.programContext;
  // A known provider ID is authoritative even when we have never imported it.
  const programs = new Set(
    versions
      .filter((version) =>
        context?.programId
          ? version.program_id === context.programId
          : context?.enrollmentId
            ? version.enrollment_id === context.enrollmentId
            : !!row.program &&
              normalize(row.program) === normalize(version.snapshot.title),
      )
      .map((version) => version.program_id),
  );
  if (programs.size !== 1)
    return { association: unknown, slots: [] as TrainingSlot[] };

  const programId = [...programs][0];
  const revisions = versions.filter(
    (version) => version.program_id === programId,
  );
  const baseline = revisions.reduce((first, plan) =>
    plan.observed_at < first.observed_at ? plan : first,
  );
  const timeline = revisions
    .map((plan) => ({ plan, since: plan.effective_at ?? plan.observed_at }))
    .sort(
      (a, b) =>
        b.since.getTime() - a.since.getTime() ||
        b.plan.major - a.plan.major ||
        b.plan.minor - a.plan.minor,
    );
  const instant = row.startedAt ?? row.completedAt;
  const time = instant ? Date.parse(instant) : null;
  // Date-only legacy rows cannot be assigned across a change on the same day.
  if (
    (time !== null && !Number.isFinite(time)) ||
    (time === null &&
      (!row.day ||
        dayAt(baseline.observed_at.getTime()) === row.day ||
        timeline.some((item) => dayAt(item.since.getTime()) === row.day)))
  )
    return {
      association: { ...unknown, programId },
      slots: [] as TrainingSlot[],
    };
  const beforeImport =
    time !== null
      ? time < baseline.observed_at.getTime()
      : row.day! < dayAt(baseline.observed_at.getTime());
  const effective = beforeImport
    ? undefined
    : timeline.find((item) =>
        time !== null
          ? item.since.getTime() <= time
          : dayAt(item.since.getTime()) < row.day!,
      );
  const plan = effective?.plan ?? baseline;
  const provenance = !effective
    ? ("baseline" as const)
    : plan.effective_at
      ? ("verified" as const)
      : ("observed" as const);

  const workouts = plan.snapshot.workouts;
  const weeks = [...new Set(workouts.map((workout) => workout.week))].sort(
    (a, b) => a - b,
  );
  const title = weekDay.exec(row.title.trim());
  const week =
    context?.week ?? (title ? weeks[Number(title[1]) - 1] : undefined);
  const inWeek = workouts.filter(
    (workout) => week === undefined || workout.week === week,
  );
  const days = [...new Set(inWeek.map((workout) => workout.day))].sort(
    (a, b) => a - b,
  );
  const day = context?.day ?? (title ? days[Number(title[2]) - 1] : undefined);
  const positioned =
    week !== undefined && day !== undefined
      ? inWeek.find((workout) => workout.day === day)
      : undefined;
  const ids = [...new Set(exerciseIds.filter(Boolean))];
  const ranked =
    positioned || !ids.length
      ? []
      : inWeek
          .map((workout) => {
            const matched = ids.filter((id) =>
              workout.exercises.some(
                (e) => e.id === id || e.alternatives.includes(id),
              ),
            ).length;
            return { workout, matched };
          })
          .sort((a, b) => b.matched - a.matched);
  const first = ranked[0];
  const fallback =
    first &&
    first.matched >= Math.min(2, ids.length) &&
    first.matched > (ranked[1]?.matched ?? 0)
      ? first.workout
      : undefined;
  const workout = positioned ?? fallback;
  const split =
    workout?.name ??
    (first?.matched >= 2 &&
    ranked
      .filter((item) => item.matched === first.matched)
      .every((item) => item.workout.name === first.workout.name)
      ? first.workout.name
      : null);
  const displayWeek = workout?.week ?? week;
  return {
    association: {
      provenance,
      programId,
      version: `v${plan.major}.${plan.minor}`,
      split,
      identity: positioned
        ? context?.week != null && context?.day != null
          ? ("provider" as const)
          : ("position" as const)
        : split
          ? ("exercise" as const)
          : ("unknown" as const),
      week:
        displayWeek === undefined
          ? null
          : weeks.indexOf(displayWeek) + 1 || null,
      day: workout
        ? [
            ...new Set(
              workouts.filter((w) => w.week === workout.week).map((w) => w.day),
            ),
          ]
            .sort((a, b) => a - b)
            .indexOf(workout.day) + 1
        : title
          ? Number(title[2])
          : null,
    },
    slots: workout ? workoutSlots(plan, workout) : [],
  };
}

export function assignPrescriptions(slots: TrainingSlot[], ids: string[]) {
  const used = new Set<string>();
  const assignments: Array<{
    slot: TrainingSlot;
    substitution: boolean;
  } | null> = ids.map(() => null);
  const ambiguous = new Set<string>();
  for (const substitution of [false, true]) {
    const candidates = ids.map((id, index) =>
      !id || assignments[index]
        ? []
        : slots.filter(
            (slot) =>
              !used.has(slot.id) &&
              !ambiguous.has(slot.id) &&
              (substitution
                ? slot.alternatives?.includes(id)
                : slot.providerExerciseId === id),
          ),
    );
    for (const [index, matches] of candidates.entries()) {
      if (!matches.length) continue;
      const slot = matches[0];
      if (
        matches.length === 1 &&
        candidates.filter((other) => other.includes(slot)).length === 1
      ) {
        assignments[index] = { slot, substitution };
        used.add(slot.id);
      } else {
        for (const candidate of matches) ambiguous.add(candidate.id);
      }
    }
  }
  return { assignments, used, ambiguous };
}

export function belowPrescription(
  slot: TrainingSlot,
  sets: { reps: number | null }[],
) {
  if (sets.length < (slot.sets ?? 0)) return true;
  return (
    slot.prescriptions?.some((target, index) => {
      const reps = sets[index]?.reps;
      const minimum = target.targetMin ?? target.target;
      return (
        reps != null &&
        minimum != null &&
        minimum > 0 &&
        reps < minimum &&
        ["rep", "reps", "reps_range", "repetition", "repetitions"].includes(
          target.targetType.toLowerCase(),
        )
      );
    }) ?? false
  );
}
