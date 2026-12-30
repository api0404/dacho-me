import { formatDayMonth, formatNumber } from "../../shared/format.ts";
import type { weightOverview } from "../home/model.ts";
import {
  weightGoalBoundary,
  weightTargetGap,
  type WeightGoalDirection,
} from "./model.ts";

export interface WeightGoalSettings {
  target?: number | null;
  direction?: WeightGoalDirection;
  activeGoal?: {
    targetMax?: number | null;
    direction?: WeightGoalDirection;
  } | null;
}
const kilos = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const signed = (value: number) =>
  (value > 0 ? "+" : value < 0 ? "−" : "±") + formatNumber(Math.abs(value), 2);

/** The words and numbers of the Weight card, the same on Home and in Body. */
export function weightSummary(
  { average, latest, current, weeklyRate }: ReturnType<typeof weightOverview>,
  day: string,
  today: string,
  settings?: WeightGoalSettings,
) {
  const target = settings?.target,
    maximum = settings?.activeGoal?.targetMax;
  const gap = weightTargetGap(
    current,
    target,
    maximum,
    settings?.direction ?? settings?.activeGoal?.direction,
  );
  return {
    value: current == null ? undefined : kilos.format(current),
    context:
      average != null
        ? "7-day average"
        : latest?.day === today
          ? "Today"
          : `On ${formatDayMonth(latest?.day ?? day)}`,
    rate: weeklyRate == null ? "" : `${signed(weeklyRate)} kg`,
    gap,
    goal:
      gap == null
        ? ""
        : gap === 0
          ? "At target"
          : `${kilos.format(Math.abs(gap))} kg to ${formatNumber(weightGoalBoundary(current!, target!, maximum), 1)} kg`,
  };
}
