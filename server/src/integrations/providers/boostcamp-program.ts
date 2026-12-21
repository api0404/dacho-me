import { object, rows, type JsonObject } from "./http.js";
class PlanError extends Error {}
function requirePlan(condition: unknown, code: string): asserts condition {
  if (!condition) throw new PlanError(code);
}
function obj(value: unknown, code: string): JsonObject {
  try {
    return object(value);
  } catch {
    throw new PlanError(code);
  }
}
function array(value: unknown, code: string, limit = 500): unknown[] {
  if (typeof value === "string") {
    requirePlan(value.length <= 8000000, code);
    try {
      value = JSON.parse(value);
    } catch {
      throw new PlanError(code);
    }
  }
  requirePlan(Array.isArray(value) && value.length <= limit, code);
  return value;
}
function str(value: unknown, code: string, limit = 240): string {
  requirePlan(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.trim().length <= limit,
    code,
  );
  return value.trim();
}
function integer(value: unknown, code: string): number {
  requirePlan(
    typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 500,
    code,
  );
  return value;
}
function num(value: unknown): number | null {
  if (value == null) return null;
  requirePlan(
    typeof value === "number" &&
      Number.isFinite(value) &&
      Math.abs(value) <= 1000000,
    "invalid_target",
  );
  return value;
}
function optional(value: unknown, limit = 240): string {
  requirePlan(
    value == null || (typeof value === "string" && value.length <= limit),
    "invalid_text",
  );
  return typeof value === "string" ? value : "";
}
function prescription(value: unknown) {
  const r = obj(value, "invalid_set");
  let intensity = r.intensity;
  if (typeof intensity === "number") intensity = [intensity];
  if (intensity != null)
    requirePlan(
      Array.isArray(intensity) && intensity.length <= 8,
      "invalid_intensity",
    );
  return {
    target: num(r.target),
    targetMin: num(r.target_min),
    targetMax: num(r.target_max),
    targetType: optional(r.target_type),
    targetUnit: optional(r.target_unit),
    intensity: Array.isArray(intensity) ? intensity.map(num) : [],
    intensityUnit: optional(r.intensity_unit),
    source: optional(r.source),
    from: optional(r.from),
  };
}
function exercise(value: unknown) {
  const r = obj(value, "invalid_exercise"),
    sets = array(r.sets, "invalid_sets", 100);
  requirePlan(sets.length, "empty_sets");
  return {
    id: str(r.id, "invalid_exercise_id"),
    key: optional(r.uniq),
    name: str(r.name, "invalid_exercise_name"),
    type: optional(r.type),
    muscles: array(r.muscles ?? [], "invalid_muscles", 30).map((m) =>
      str(m, "invalid_muscle"),
    ),
    note: optional(r.notes, 4000),
    alternatives: array(r.alternatives ?? [], "invalid_alternatives", 100).map(
      (a) =>
        str(
          a && typeof a === "object" && !Array.isArray(a) ? object(a).id : a,
          "invalid_alternative",
        ),
    ),
    sets: sets.map(prescription),
  };
}
function workout(value: unknown) {
  const r = obj(value, "invalid_workout"),
    exercises = array(r.exercises, "invalid_exercises", 100);
  requirePlan(exercises.length, "empty_workout");
  const week = integer(r.week, "invalid_week"),
    day = integer(r.day, "invalid_day");
  return {
    id: "week:" + week + ":day:" + day,
    week,
    day,
    name: str(r.name, "invalid_workout_name"),
    exercises: exercises.map(exercise),
  };
}
type Workout = ReturnType<typeof workout>;
function signature(exercises: ReturnType<typeof exercise>[]) {
  return JSON.stringify(
    exercises.map((e) => [
      e.id,
      e.sets.map((s) => [
        s.target,
        s.targetMin,
        s.targetMax,
        s.targetType,
        s.targetUnit,
        s.intensity,
        s.intensityUnit,
      ]),
    ]),
  );
}
function normalizeProgram(pull: JsonObject, home: JsonObject) {
  const items = home.data;
  requirePlan(Array.isArray(items) && items.length <= 100, "home_unavailable");
  const active = items.filter(
    (r): r is JsonObject =>
      !!r && typeof r === "object" && !Array.isArray(r) && r.status === "doing",
  );
  requirePlan(active.length === 1, "no_unique_active_program");
  const current = active[0];
  const programId = str(current.program_id, "missing_program_id"),
    enrollmentId = str(current.program_log_id, "missing_enrollment_id");
  const next = obj(current.nextWorkout, "missing_next_workout"),
    week = integer(next.week, "invalid_week"),
    day = integer(next.day, "invalid_day");
  const nextExercises = array(
    next.exercises,
    "missing_next_exercises",
    100,
  ).map(exercise);
  requirePlan(nextExercises.length, "missing_next_exercises");
  let section: JsonObject;
  try {
    section = object(object(object(pull.data).paged).user_program);
  } catch {
    throw new PlanError("own_programs_unavailable");
  }
  requirePlan(
    section.hasMore === false && Array.isArray(section.updated),
    "incomplete_programs",
  );
  const matches = rows(section.updated).filter((r) => r.id === programId);
  requirePlan(matches.length === 1, "active_program_not_in_own_programs");
  const own = matches[0];
  const candidates: {
    index: number;
    variant: JsonObject;
    workouts: Workout[];
  }[] = [];
  for (const [index, value] of array(
    own.variations,
    "invalid_variations",
    50,
  ).entries()) {
    const variant = obj(value, "invalid_variation"),
      raw = array(variant.workouts, "invalid_workouts", 500);
    if (!raw.length) continue;
    const workouts = raw.map(workout);
    requirePlan(
      new Set(workouts.map((w) => w.id)).size === workouts.length,
      "duplicate_workout",
    );
    const weeks = array(variant.weeks ?? own.weeks, "invalid_weeks", 100).map(
      (w) => obj(w, "invalid_week_structure"),
    );
    requirePlan(
      weeks.length && weeks.every((w) => Array.isArray(w.days)),
      "invalid_week_structure",
    );
    const expected = weeks
      .map((w) => (w.days as unknown[]).length)
      .sort((a, b) => a - b);
    const actual = [...new Set(workouts.map((w) => w.week))]
      .map((n) => workouts.filter((w) => w.week === n).length)
      .sort((a, b) => a - b);
    requirePlan(
      JSON.stringify(expected) === JSON.stringify(actual),
      "incomplete_workouts",
    );
    const nextMatches = workouts.filter(
      (w) => w.week === week && w.day === day,
    );
    if (
      nextMatches.length === 1 &&
      signature(nextMatches[0].exercises) === signature(nextExercises)
    )
      candidates.push({
        index,
        variant,
        workouts: workouts.sort((a, b) => a.week - b.week || a.day - b.day),
      });
  }
  requirePlan(candidates.length === 1, "next_workout_mismatch_or_ambiguous");
  const { index, variant, workouts } = candidates[0];
  return {
    programId,
    enrollmentId,
    week,
    day,
    snapshot: {
      title: str(own.title, "missing_title"),
      variation: optional(variant.name),
      variationIndex: index,
      workouts,
    },
  };
}
export function readProgram(pull: JsonObject, home: JsonObject) {
  try {
    return { state: "verified" as const, plan: normalizeProgram(pull, home) };
  } catch (error) {
    return {
      state: "unavailable" as const,
      reason:
        error instanceof PlanError ? error.message : "invalid_program_payload",
    };
  }
}
