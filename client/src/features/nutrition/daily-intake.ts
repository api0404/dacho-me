import { formatCalories as whole } from "../../shared/format";
import { macroLabels, type Goals, type Macros } from "./types";
/** One day of eating as Home and the Nutrition page show it. */
export type DailyIntakeView = {
  value: string;
  unit: string;
  context?: string;
  delta?: string;
  progress?: number;
  rows: {
    label: string;
    value: string;
    amount: string;
    secondary?: string;
    fraction?: number;
  }[];
};
const fraction = (used: number | null | undefined, goal?: number) =>
  used == null || !goal ? undefined : Math.max(0, Math.min(1, used / goal));
/** Leads with the calories left. Without a target it shows what was eaten. */
export function dailyIntake(
  totals: Macros,
  goals?: Partial<Goals>,
): DailyIntakeView {
  const kcal = totals.kcal,
    target = goals?.kcal || undefined;
  const gap = kcal == null || target == null ? null : target - kcal;
  return {
    value: whole(gap == null ? kcal : Math.abs(gap)),
    unit:
      gap == null
        ? "kcal eaten"
        : gap < 0
          ? "kcal over target"
          : "kcal remaining",
    context:
      target == null
        ? undefined
        : (kcal == null ? "Target " : whole(kcal) + " / ") +
          whole(target) +
          " kcal",
    delta: gap == null ? undefined : whole((kcal! / target!) * 100) + "%",
    progress: fraction(kcal, target),
    rows: (["protein", "carbs", "fat"] as const).map((key) => {
      const used = totals[key],
        goal = goals?.[key];
      const amount = whole(used),
        secondary = goal
          ? "/ " + whole(goal) + " g"
          : used == null
            ? undefined
            : "g";
      return {
        label: macroLabels[key],
        amount,
        secondary,
        value: secondary ? amount + " " + secondary : amount,
        fraction: fraction(used, goal),
      };
    }),
  };
}
