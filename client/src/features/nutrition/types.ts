import { formatNumber, formatDate } from "../../shared/format";
export type Macros = Record<
  "kcal" | "protein" | "carbs" | "fat",
  number | null
>;
export type Goals = Record<keyof Macros, number>;
export interface Food {
  id: string;
  name: string;
  brand: string;
  category: string;
  unit: "g" | "ml" | null;
  macros: Macros;
  source: string;
  notes: string;
  favorite: boolean;
  typical: number | null;
  suggested: number | null;
}
export interface Entry {
  id: string;
  foodId: string | null;
  name: string;
  quantity: number | null;
  unit: string;
  macros: Macros;
  quantityStatus: string;
  source: string;
  notes: string;
  revision: string;
}
export interface Summary {
  day: string;
  count: number;
  totals: Macros;
  completeness: string;
  confidence: string;
  partial: boolean;
}
export interface Day extends Summary {
  entries: Entry[];
}
export const targets: Goals = {
  kcal: 3250,
  protein: 180,
  carbs: 408,
  fat: 100,
};
const vienna = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Vienna",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const today = () => vienna.format(new Date());
export const formatDay = formatDate;
export const fmt = formatNumber;
export const macroLabels = {
  protein: "Protein",
  carbs: "Carbs",
  fat: "Fat",
} as const;

export { formatCalories as kcal } from "../../shared/format";
export const isCompleted = (day?: Pick<Summary, "completeness">) =>
  !!day &&
  ["Vollständig", "Wahrscheinlich vollständig"].includes(day.completeness);
export function completenessLabel(
  day?: Pick<Summary, "count" | "completeness">,
) {
  if (!day?.count) return "Untracked";
  if (day.completeness === "Vollständig") return "Complete";
  if (day.completeness === "Wahrscheinlich vollständig")
    return "Probably complete";
  return "Incomplete";
}
export function intakeAverages(days: Summary[]) {
  const logged = days.filter(
    (day) =>
      day.count > 0 &&
      day.totals.kcal != null &&
      Number.isFinite(day.totals.kcal),
  );
  const completed = logged.filter(isCompleted);
  const average = (items: Summary[]) =>
    items.length
      ? items.reduce((sum, day) => sum + day.totals.kcal!, 0) / items.length
      : null;
  return {
    completed: average(completed),
    completedCount: completed.length,
    logged: average(logged),
    loggedCount: logged.length,
    completeCount: logged.filter((day) => day.completeness === "Vollständig")
      .length,
    probableCount: logged.filter(
      (day) => day.completeness === "Wahrscheinlich vollständig",
    ).length,
    partialCount: logged.filter((day) => !isCompleted(day)).length,
  };
}
