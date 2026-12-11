import { formatNumber, formatDate, formatWeight } from "../../shared/format.ts";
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
    return formatWeight(point.value) + " kg · 7-day average";
  return point.label.replace(/\d+(?:\.\d+)?/g, (value) =>
    number(Number(value), 2),
  );
}

export const currentLabel = (goal: EvaluatedGoal) =>
  goal.type === "body_weight" || !goal.current
    ? "Current"
    : goal.bestSinceStart
      ? "Best since start"
      : "Latest before start";
