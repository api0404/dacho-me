import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { TrainingSlot } from "./model.js";

const text = z.string().max(4000);
const id = z.string().min(1).max(240);
const numeric = z.number().finite().nullable();
const prescription = z.object({
  target: numeric,
  targetMin: numeric,
  targetMax: numeric,
  targetType: text,
  targetUnit: text,
  intensity: z.array(numeric).max(8),
  intensityUnit: text,
  source: text,
  from: text,
});
const exercise = z.object({
  id,
  key: text,
  name: id,
  type: text,
  muscles: z.array(id).max(30),
  note: text,
  alternatives: z.array(id).max(100),
  sets: z.array(prescription).min(1).max(100),
});
const workout = z.object({
  id,
  week: z.number().int().nonnegative().max(500),
  day: z.number().int().nonnegative().max(500),
  name: id,
  exercises: z.array(exercise).min(1).max(100),
});
export const snapshotSchema = z.object({
  title: id,
  variation: text,
  variationIndex: z.number().int().nonnegative(),
  workouts: z.array(workout).min(1).max(500),
});
export const verifiedPlanSchema = z.object({
  programId: id,
  enrollmentId: id,
  week: z.number().int().nonnegative(),
  day: z.number().int().nonnegative(),
  snapshot: snapshotSchema,
  effectiveAt: z.iso.datetime({ offset: true }).optional(),
});
export const programResultSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("verified"), plan: verifiedPlanSchema }),
  z.object({ state: z.literal("unavailable"), reason: z.string().max(100) }),
]);
export type VerifiedPlan = z.infer<typeof verifiedPlanSchema>;
type Snapshot = z.infer<typeof snapshotSchema>;
type SetPrescription = z.infer<typeof prescription>;
export type StoredPlan = {
  major: number;
  minor: number;
  program_id: string;
  enrollment_id: string;
  content_hash: string;
  snapshot: Snapshot;
  observed_at: Date;
  checked_at: Date;
  effective_at?: Date | null;
  current_week: number;
  next_day: number;
};

export function planHash(snapshot: Snapshot) {
  // Zod reconstructs fixed-order objects; arrays preserve prescribed order.
  return createHash("sha256")
    .update(JSON.stringify(snapshotSchema.parse(snapshot)))
    .digest("hex");
}
export function nextPlanVersion(
  previous:
    | Pick<StoredPlan, "major" | "minor" | "program_id" | "content_hash">
    | undefined,
  plan: VerifiedPlan,
) {
  const hash = planHash(plan.snapshot);
  if (!previous) return { major: 1, minor: 0, hash, changed: true };
  if (previous.program_id !== plan.programId)
    return { major: previous.major + 1, minor: 0, hash, changed: true };
  if (previous.content_hash === hash)
    return {
      major: previous.major,
      minor: previous.minor,
      hash,
      changed: false,
    };
  return {
    major: previous.major,
    minor: previous.minor + 1,
    hash,
    changed: true,
  };
}
// Caller holds the account's sync connection lock inside the import transaction.
export async function saveProgram(
  client: PoolClient,
  user: string,
  plan: VerifiedPlan,
) {
  const {
    rows: [previous],
  } = await client.query<StoredPlan>(
    "SELECT * FROM training.boostcamp_program_versions WHERE user_id=$1 ORDER BY major DESC, minor DESC LIMIT 1",
    [user],
  );
  const version = nextPlanVersion(previous, plan);
  if (version.changed) {
    await client.query(
      `INSERT INTO training.boostcamp_program_versions
        (user_id,major,minor,program_id,enrollment_id,content_hash,snapshot,current_week,next_day,effective_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        user,
        version.major,
        version.minor,
        plan.programId,
        plan.enrollmentId,
        version.hash,
        plan.snapshot,
        plan.week,
        plan.day,
        plan.effectiveAt ?? null,
      ],
    );
  } else {
    await client.query(
      `UPDATE training.boostcamp_program_versions SET checked_at=CURRENT_TIMESTAMP,
        enrollment_id=$4,current_week=$5,next_day=$6 WHERE user_id=$1 AND major=$2 AND minor=$3`,
      [
        user,
        version.major,
        version.minor,
        plan.enrollmentId,
        plan.week,
        plan.day,
      ],
    );
  }
  return {
    state: "imported",
    version: `v${version.major}.${version.minor}`,
    changed: version.changed,
    title: plan.snapshot.title,
    weeks: new Set(plan.snapshot.workouts.map((w) => w.week)).size,
    workouts: plan.snapshot.workouts.length,
    currentWeek: plan.week,
    nextDay: plan.day,
  };
}

type Range = readonly [number | null, number | null];
function common(ranges: Range[]): Range {
  const first = ranges[0];
  return first && ranges.every((r) => r[0] === first[0] && r[1] === first[1])
    ? first
    : [null, null];
}
function reps(set: SetPrescription): Range {
  if (
    !["rep", "reps", "reps_range", "repetition", "repetitions"].some((unit) =>
      [set.targetType.toLowerCase(), set.targetUnit.toLowerCase()].includes(
        unit,
      ),
    )
  )
    return [null, null];
  const min = set.targetMin ?? set.target,
    max = set.targetMax ?? set.target;
  return min !== null && max !== null && min > 0 && max >= min
    ? [min, max]
    : [null, null];
}
function rir(set: SetPrescription): Range {
  const [a, b = a] = set.intensity;
  if (a == null || b == null || a < 0 || b < a || b > 10) return [null, null];
  const unit = set.intensityUnit.toLowerCase();
  if (unit === "rir" || unit === "rir_range") return [a, b];
  if ((unit === "rpe" || unit === "rpe_range") && a > 0)
    return [10 - b, 10 - a];
  return [null, null];
}
export function currentProgramSlots(plan: StoredPlan): TrainingSlot[] {
  return plan.snapshot.workouts
    .filter((w) => w.week === plan.current_week)
    .flatMap((w) => workoutSlots(plan, w));
}

export function workoutSlots(
  plan: StoredPlan,
  w: Snapshot["workouts"][number],
): TrainingSlot[] {
  return w.exercises.map((e, i) => ({
    id: JSON.stringify([w.id, e.key || e.id, i]),
    name: e.name,
    alias: "",
    day: w.name,
    weekday: "",
    order: i + 1,
    sets: e.sets.length,
    reps: common(e.sets.map(reps)),
    rir: common(e.sets.map(rir)),
    muscle: e.muscles.length === 1 ? e.muscles[0] : "",
    perSide: false,
    technique: false,
    note: e.note,
    version: plan.observed_at.toISOString().slice(0, 10),
    providerExerciseId: e.id,
    alternatives: e.alternatives,
    prescriptions: e.sets,
  }));
}

/** Keep each provider workout's raw position. Names and array offsets are not identities. */
export function currentProgramDays(plan: StoredPlan) {
  return plan.snapshot.workouts
    .filter((w) => w.week === plan.current_week)
    .sort((a, b) => a.day - b.day)
    .map((w) => {
      const slots = workoutSlots(plan, w);
      return {
        name: w.name,
        weekday: "",
        providerDay: w.day,
        providerWorkoutId: w.id,
        sets: slots.every((slot) => slot.sets !== null)
          ? slots.reduce((sum, slot) => sum + slot.sets!, 0)
          : null,
        slots,
      };
    });
}
