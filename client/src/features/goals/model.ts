import { formatNumber, formatDate, formatWeight } from "../../shared/format.ts";
import { weightTargetGap } from "../weight/model.ts";
import { epley } from "../../../../server/src/domains/training/strength.ts";
import type {
  EvaluatedGoal,
  Milestone,
} from "../../../../server/src/domains/goals/model.ts";
export type { EvaluatedGoal };
export interface Overview {
  connected: boolean;
  sources: { goals: string; milestones: string } | null;
  types: string[];
  goals: EvaluatedGoal[];
  milestones: (Milestone & {
    remainingDays: number;
    total: number;
    achieved: number;
  })[];
  exercises: { series: string; name: string; mode: string; perSide: boolean }[];
  errors: string[];
}
export const number = formatNumber;
export const percent = (value: number | null) =>
  value == null ? "—" : number(value, 0) + "%";
const loadUnit = (goal: { exercise?: string }) => {
  try {
    return JSON.parse(goal.exercise ?? "")[2] === "dumbbell" ? "kg/hand" : "kg";
  } catch {
    return "kg";
  }
};
export const targetLabel = (
  goal: Pick<
    EvaluatedGoal,
    "type" | "target" | "targetMax" | "reps" | "sets"
  > & { exercise?: string },
) =>
  goal.type === "body_weight"
    ? `${formatWeight(goal.target)}${goal.targetMax ? "–" + formatWeight(goal.targetMax) : ""} kg`
    : goal.type === "weight_reps"
      ? `${number(goal.target, 2)} ${loadUnit(goal)} × ${goal.reps}`
      : `${goal.sets} × ${goal.reps}${goal.target ? " · ≥" + number(goal.target, 2) + " kg" : ""}`;
export const dateLabel = formatDate;
export const daysLabel = (days: number) =>
  !Number.isFinite(days)
    ? "No date"
    : days < 0
      ? `${Math.abs(days)} days overdue`
      : days === 0
        ? "Due today"
        : `${days} days left`;

// Keep unknown percentages after measurable goals and preserve source order for ties.
export function goalsByProximity<T extends { proximity: number | null }>(
  goals: readonly T[],
): T[] {
  return [...goals].sort(
    (a, b) => (a.proximity ?? Infinity) - (b.proximity ?? Infinity),
  );
}

export const scheduleLabels = {
  "on-track": "On track",
  ahead: "Ahead of schedule",
  behind: "Behind schedule",
  insufficient: "Insufficient data",
} as const;
export const goalUnit = (goal: EvaluatedGoal) =>
  goal.unit.replace("e1RM", "estimated strength");
export function performanceLabel(
  goal: EvaluatedGoal,
  point: EvaluatedGoal["current"] | EvaluatedGoal["baseline"],
) {
  if (!point) return "No compatible records";
  if (goal.type === "body_weight")
    return (
      formatWeight(point.value) +
      " kg" +
      (point.label.includes("average") ? " · 7-day average" : "")
    );
  return point.label.replace(/\d+(?:\.\d+)?/g, (value) =>
    number(Number(value), 2),
  );
}

/** Progress since the start as a whole percentage, null without a start. */
export const shownProgress = (goal: Pick<EvaluatedGoal, "progress">) =>
  goal.progress == null
    ? null
    : Math.round(Math.max(0, Math.min(100, goal.progress)));

export function currentValue(goal: EvaluatedGoal) {
  if (!goal.current) return "—";
  return goal.type === "body_weight"
    ? goal.current.value.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })
    : performanceLabel(goal, goal.current);
}

/** What is left to the target in kilograms or repetitions. */
export function remainingLabel(goal: EvaluatedGoal) {
  if (!goal.current) return "";
  if (goal.type === "body_weight") {
    const gap = weightTargetGap(
      goal.current.value,
      goal.target,
      goal.targetMax,
      goal.weightDirection ?? undefined,
    );
    return gap ? `${number(Math.abs(gap))} kg to go` : "At target";
  }
  const gap = goal.targetValue - goal.current.value;
  // Estimated strength can be there before the target set was performed.
  return gap > 0
    ? `${number(gap)} ${goalUnit(goal)} to go`
    : `${targetLabel(goal)} still to be performed`;
}

export const currentLabel = (goal: EvaluatedGoal) =>
  goal.type === "body_weight" || !goal.current
    ? "Current"
    : goal.bestSinceStart
      ? "Best since start"
      : "Latest before start";

/** Where a goal starts from: as saved, from recorded results, or entered by hand. */
export interface StartDraft {
  mode: "keep" | "records" | "own";
  day: string;
  value: string;
  reps: string;
}
const decimalOf = (value: string) => Number(value.replace(",", "."));

/** The start as the server stores it, or undefined while an entry is incomplete. */
export function enteredStart(
  start: StartDraft,
  goal: { type: string; exercise: string; reps: string; sets: string },
): { value: number; day: string; label: string } | undefined {
  if (!start.day) return;
  if (goal.type === "sets_reps") {
    const done = start.reps
      .split(/[^\d]+/)
      .filter(Boolean)
      .map(Number)
      .slice(0, Number(goal.sets));
    if (!done.length) return;
    // Only repetitions up to the target count, as in recorded sessions.
    return {
      value: done.reduce(
        (sum, reps) => sum + Math.min(reps, Number(goal.reps)),
        0,
      ),
      day: start.day,
      label: done.join("/") + " reps",
    };
  }
  const load = decimalOf(start.value);
  if (!start.value.trim() || !Number.isFinite(load) || load <= 0) return;
  if (goal.type === "body_weight")
    return { value: load, day: start.day, label: load + " kg" };
  const reps = Number(start.reps);
  if (!Number.isInteger(reps) || reps < 1 || reps > 30) return;
  return {
    value: epley(load, reps),
    day: start.day,
    label: `${load} ${loadUnit(goal)} × ${reps}`,
  };
}
/** An earlier version of a goal, kept when it was changed. */
export interface GoalVersion {
  changedAt: string;
  definition: Pick<
    EvaluatedGoal,
    "name" | "type" | "target" | "targetMax" | "reps" | "sets"
  > & { exercise?: string; deadline?: string };
}
