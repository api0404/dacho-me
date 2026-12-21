import {
  dayOf as calendarDay,
  defaultTimezone,
} from "../../shared/calendar.js";
import {
  dailyValues,
  rollingTrend,
  dayNumber,
  DAY_MS,
} from "../weight/trend.js";
import { epley } from "../training/strength.js";
export { epley } from "../training/strength.js";
import type { sessionsFrom } from "../training/model.js";
export type GoalType = "body_weight" | "weight_reps" | "sets_reps";
export interface Goal {
  id: string;
  name: string;
  type: GoalType;
  exercise: string;
  target: number;
  targetMax: number | null;
  reps: number;
  sets: number;
  milestone: string | null;
  deadline: string;
  createdAt: string;
  baseline: { value: number; day: string; label: string } | null;
  achievedAt: string | null;
  origin: string;
}
export interface Milestone {
  id: string;
  name: string;
  deadline: string;
}
export type Session = ReturnType<typeof sessionsFrom>["sessions"][number];
export type Weight = { id: string; day: string; kg: number };
export type Point = {
  day: string;
  value: number;
  label: string;
  id: string;
  achieved: boolean;
};
export const createdDay = (stamp: string, timezone = defaultTimezone) =>
  stamp.length > 10 && Number.isFinite(Date.parse(stamp))
    ? calendarDay(stamp, timezone)
    : stamp.slice(0, 10);
const perHand = (series: string) => {
  try {
    return JSON.parse(series)[2] === "dumbbell";
  } catch {
    return false;
  }
};
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const dayOf = (n: number) =>
  new Date(Math.floor(n) * DAY_MS).toISOString().slice(0, 10);

export function historyFor(
  goal: Pick<
    Goal,
    "type" | "exercise" | "target" | "targetMax" | "reps" | "sets"
  >,
  weights: Weight[],
  sessions: Session[],
  today: string,
): Point[] {
  if (goal.type === "body_weight") {
    const days = dailyValues(weights.filter((w) => w.day <= today));
    return rollingTrend(days).map((point) => ({
      day: dayOf(point.x),
      value: point.kg,
      label: `${point.kg.toFixed(2)} kg · 7-day average`,
      id: "",
      achieved: false,
    }));
  }
  return sessions
    .flatMap((session) => {
      if (!session.day || session.day > today) return [];
      const exercise = session.exercises.find(
        (exercise) => exercise.series === goal.exercise,
      );
      if (!exercise) return [];
      // Assistance, unknown load conventions and mixed exercise IDs never become weighted goals.
      if (
        goal.type === "weight_reps" &&
        !["barbell", "dumbbell", "equipment", "weighted"].includes(
          exercise.mode,
        )
      )
        return [];
      const working = exercise.sets.filter((set) => set.setType !== "warmup");
      const numbered = new Map<number, (typeof exercise.sets)[number]>();
      for (const set of working) {
        if (set.order != null && Number.isInteger(set.order) && set.order > 0) {
          const previous = numbered.get(set.order);
          if (
            previous &&
            (previous.load !== set.load || previous.reps !== set.reps)
          )
            return [];
          numbered.set(set.order, set);
        }
      }
      const sets = working
        .filter(
          (set) =>
            set.order == null ||
            !numbered.has(set.order) ||
            numbered.get(set.order) === set,
        )
        .filter(
          (set) =>
            set.reps !== null &&
            Number.isInteger(set.reps) &&
            set.reps > 0 &&
            (goal.type === "sets_reps" ||
              (set.load !== null &&
                Number.isFinite(set.load) &&
                set.load > 0 &&
                set.reps <= 30)),
        );
      if (!sets.length) return [];
      const sorted = [...sets].sort((a, b) => b.reps! - a.reps!);
      const qualifying = sorted.filter((set) =>
        goal.target <= 0
          ? exercise.mode !== "assisted"
          : set.load != null && set.load >= goal.target,
      );
      const chosen =
        goal.type === "weight_reps"
          ? sets.reduce((best, set) =>
              epley(set.load!, set.reps!) > epley(best.load!, best.reps!)
                ? set
                : best,
            )
          : qualifying[Math.min(goal.sets, qualifying.length) - 1];
      if (!chosen)
        return [
          {
            day: session.day,
            value: 0,
            label: "No qualifying sets",
            id: session.id,
            achieved: false,
          },
        ];
      const actual =
        goal.type === "weight_reps"
          ? sets.some(
              (set) => set.load! >= goal.target && set.reps! >= goal.reps,
            )
          : qualifying.length >= goal.sets &&
            qualifying[goal.sets - 1].reps! >= goal.reps;
      return [
        {
          day: session.day,
          value:
            goal.type === "weight_reps"
              ? epley(chosen.load!, chosen.reps!)
              : qualifying
                  .slice(0, goal.sets)
                  .reduce(
                    (sum, set) => sum + Math.min(set.reps!, goal.reps),
                    0,
                  ),
          label:
            goal.type === "weight_reps"
              ? `${chosen.load} ${exercise.mode === "dumbbell" ? "kg/hand" : "kg"} × ${chosen.reps}`
              : qualifying
                  .slice(0, goal.sets)
                  .map((set) => set.reps)
                  .join("/") +
                ` reps${goal.target ? ` · ≥${goal.target} kg` : ""}`,
          id: session.id,
          achieved: actual,
        },
      ];
    })
    .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
}

export type ScheduleStatus = "on-track" | "ahead" | "behind" | "insufficient";
export function scheduleComparison(
  baseline: Goal["baseline"],
  current: Point | null,
  target: number,
  creation: string,
  deadline: string,
  today: string,
  stale: boolean,
  achieved: boolean,
) {
  const start = baseline ? [baseline.day, creation].sort().at(-1)! : creation;
  const span = dayNumber(deadline) - dayNumber(start),
    elapsed = dayNumber(today) - dayNumber(start);
  const change = baseline ? target - baseline.value : 0;
  if (
    !baseline ||
    !current ||
    !Number.isFinite(baseline.value) ||
    !Number.isFinite(current.value) ||
    !Number.isFinite(target) ||
    !Number.isFinite(elapsed) ||
    stale ||
    !Number.isFinite(span) ||
    span <= 0 ||
    elapsed < 1 ||
    current.day <= start ||
    Math.abs(change) < 1e-8
  )
    return {
      status: "insufficient" as ScheduleStatus,
      expectedProgress: null,
      actualProgress: null,
      difference: null,
      expectedValue: null,
      asOf: today,
    };
  const expectedProgress = clamp((elapsed / span) * 100);
  const actualProgress = ((current.value - baseline.value) / change) * 100;
  const difference = actualProgress - expectedProgress;
  const status: ScheduleStatus =
    !achieved && today > deadline
      ? "behind"
      : difference > 5 + 1e-8
        ? "ahead"
        : difference < -5 - 1e-8
          ? "behind"
          : "on-track";
  return {
    status,
    expectedProgress,
    actualProgress,
    difference,
    expectedValue: baseline.value + (change * expectedProgress) / 100,
    asOf: today,
  };
}

/** Nearest unfinished future milestone, then the most recent overdue/achieved target. */
export function relevantWeightGoal<
  T extends {
    type: string;
    target: number;
    deadline: string;
    achievedAt: string | null;
    status?: string;
  },
>(goals: readonly T[], today: string): T | undefined {
  const valid = goals.filter(
    (goal) =>
      goal.type === "body_weight" &&
      Number.isFinite(goal.target) &&
      goal.target > 0 &&
      Number.isFinite(Date.parse(goal.deadline)) &&
      goal.status !== "invalid",
  );
  const active = valid.filter((goal) => !goal.achievedAt);
  return (
    [...active]
      .filter((goal) => goal.deadline >= today)
      .sort((a, b) => a.deadline.localeCompare(b.deadline))[0] ??
    [...active].sort((a, b) => b.deadline.localeCompare(a.deadline))[0] ??
    [...valid].sort((a, b) => b.deadline.localeCompare(a.deadline))[0]
  );
}

export type WeightGoalDirection = "gain" | "loss" | "maintain" | "unknown";
export function weightGoalDirection(
  baseline: number | null | undefined,
  target: number,
  targetMax?: number | null,
): WeightGoalDirection {
  if (baseline == null || !Number.isFinite(baseline)) return "unknown";
  if (baseline < target) return "gain";
  if (baseline > (targetMax ?? target)) return "loss";
  return "maintain";
}
export function evaluateGoal(
  goal: Goal,
  milestone: Milestone | undefined,
  weights: Weight[],
  sessions: Session[],
  today: string,
  timezone = defaultTimezone,
) {
  const valid =
    (goal.targetMax == null ||
      (Number.isFinite(goal.targetMax) && goal.targetMax >= goal.target)) &&
    Number.isFinite(goal.target) &&
    goal.target >=
      (goal.type === "body_weight" ? 1 : goal.type === "sets_reps" ? 0 : 0.1) &&
    Number.isFinite(Date.parse(milestone?.deadline || goal.deadline)) &&
    (goal.type === "body_weight" ||
      (Number.isInteger(goal.reps) &&
        goal.reps > 0 &&
        Number.isInteger(goal.sets) &&
        goal.sets > 0));
  const history = valid ? historyFor(goal, weights, sessions, today) : [];
  const latest = history.at(-1) ?? null;
  const baseline = goal.baseline;
  const weightDirection =
    goal.type === "body_weight"
      ? weightGoalDirection(baseline?.value, goal.target, goal.targetMax)
      : null;
  const targetValue =
    goal.type === "body_weight"
      ? weightDirection === "loss"
        ? (goal.targetMax ?? goal.target)
        : weightDirection === "maintain"
          ? baseline!.value
          : goal.target
      : goal.type === "weight_reps"
        ? epley(goal.target, goal.reps)
        : goal.sets * goal.reps;
  const direction = weightDirection === "loss" ? -1 : 1;
  const deadline = milestone?.deadline || goal.deadline;
  const remainingDays = Number.isFinite(dayNumber(deadline))
    ? Math.ceil(dayNumber(deadline) - dayNumber(today))
    : 0;
  const creation = createdDay(goal.createdAt, timezone);
  const previous = history.filter((point) => point.day < creation).at(-1);
  // Strength milestones measure the highest demonstrated performance, not the last training load.
  // Ties prefer the latest session. Keep the unaggregated history for inspection.
  const best = (points: Point[]) =>
    points.reduce<Point | null>(
      (top, point) => (!top || point.value >= top.value ? point : top),
      null,
    );
  const isExercise = goal.type !== "body_weight";
  const bestSinceStart = isExercise
    ? best(history.filter((point) => point.day >= creation))
    : null;
  const recentBest = isExercise
    ? best(
        history.filter((point) => dayNumber(today) - dayNumber(point.day) < 30),
      )
    : null;
  const current = bestSinceStart ?? latest;
  const scheduleCurrent = isExercise ? recentBest : current;
  const afterCreation = [
    ...(previous ? [previous] : []),
    ...history.filter((point) => point.day >= creation),
  ];
  const reached = afterCreation.find((point) =>
    goal.type === "body_weight"
      ? goal.targetMax != null
        ? point.value >= goal.target && point.value <= goal.targetMax
        : weightDirection === "maintain" || weightDirection === "unknown"
          ? point.value === goal.target
          : direction * (point.value - goal.target) >= 0
      : point.achieved,
  );
  const proximity =
    current && targetValue > 0
      ? clamp(
          goal.type === "body_weight" && direction < 0
            ? (targetValue / current.value) * 100
            : (current.value / targetValue) * 100,
        )
      : null;
  const required = baseline ? direction * (targetValue - baseline.value) : null;
  const progress =
    current && baseline && required != null
      ? required > 0
        ? ((direction * (current.value - baseline.value)) / required) * 100
        : weightDirection === "maintain"
          ? current.value >= goal.target &&
            current.value <= (goal.targetMax ?? goal.target)
            ? 100
            : 0
          : direction * (current.value - targetValue) >= 0
            ? 100
            : 0
      : null;
  const stale = latest
    ? dayNumber(today) - dayNumber(latest.day) >
      (goal.type === "body_weight" ? 7 : 21)
    : false;
  const achievedAt = goal.achievedAt || reached?.day || null;
  const schedule = scheduleComparison(
    baseline,
    scheduleCurrent,
    targetValue,
    creation,
    deadline,
    today,
    stale,
    !!achievedAt,
  );
  return {
    ...goal,
    schedule,
    deadline,
    history,
    records:
      goal.type === "body_weight"
        ? weights
            .filter((w) => w.day <= today)
            .sort((a, b) => a.day.localeCompare(b.day))
            .map((w) => ({
              day: w.day,
              label: `${w.kg} kg`,
              id: w.id,
              achieved: false,
            }))
        : history,
    current,
    latest,
    bestSinceStart,
    recentBest,
    targetValue,
    weightDirection,
    proximity,
    progress,
    stale,
    achievedAt,
    remainingDays,
    actualChange: current && baseline ? current.value - baseline.value : null,
    requiredWeekly: achievedAt
      ? 0
      : scheduleCurrent && !stale && remainingDays > 0
        ? ((goal.type === "body_weight"
            ? goal.targetMax != null
              ? scheduleCurrent.value < goal.target
                ? goal.target - scheduleCurrent.value
                : scheduleCurrent.value > goal.targetMax
                  ? goal.targetMax - scheduleCurrent.value
                  : 0
              : targetValue - scheduleCurrent.value
            : Math.max(0, targetValue - scheduleCurrent.value)) *
            7) /
          remainingDays
        : null,
    status: !valid
      ? "invalid"
      : achievedAt
        ? "achieved"
        : !current
          ? "missing"
          : stale
            ? "outdated"
            : remainingDays < 0
              ? "overdue"
              : "active",
    requiredLine:
      valid &&
      baseline &&
      dayNumber(deadline) > dayNumber([baseline.day, creation].sort().at(-1)!)
        ? [
            {
              day: [baseline.day, creation].sort().at(-1)!,
              value: baseline.value,
            },
            { day: deadline, value: targetValue },
          ]
        : [],
    unit:
      goal.type === "body_weight"
        ? "kg"
        : goal.type === "weight_reps"
          ? perHand(goal.exercise)
            ? "kg/hand e1RM"
            : "kg e1RM"
          : "reps",
  };
}
export type EvaluatedGoal = ReturnType<typeof evaluateGoal>;
