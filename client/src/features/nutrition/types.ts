import { accountTimezone, calendarDay } from "../../shared/calendar.ts";
import { formatNumber, formatDate } from "../../shared/format.ts";
import { normalizeSearch } from "../../shared/searchText.ts";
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
  /** May fill up a suggested meal. Missing from an older server. */
  snack?: boolean;
  /** Its portion as a snack, in the unit. Null while the default applies. */
  snackMinimum?: number | null;
  snackMaximum?: number | null;
  typical: number | null;
  suggested: number | null;
  amountPerPiece?: number | null;
  /** Times logged in the last 30 days, and the amounts used most often. */
  uses?: number;
  portions?: ({ quantity: number } | { pieces: number })[];
}
/** The reference foods whose nutrients count for a food, null without a link. */
export interface FoodComponents {
  mapping: {
    unit: "g" | "ml";
    status: "estimated" | "verified";
    /** Grams per 100 g or ml. The name is null if the release lacks the code. */
    components: { code: string; grams: number; name: string | null }[];
  } | null;
  /** Per 100 g or ml: the food's own value and what its components add up to. */
  macroWarnings: { macro: keyof Macros; food: number; components: number }[];
  /** Own values per 100 g or ml, which replace those of the components. */
  overrides: {
    unit: "g" | "ml";
    revision: string;
    nutrients: OwnNutrient[];
  } | null;
}
export interface OwnNutrient {
  code: string;
  name: string;
  /** Null while the reference data is missing. */
  unit: string | null;
  /** Null states that the amount is unknown, which is not zero. */
  value: number | null;
  source: string;
  status: "estimated" | "verified";
  /** What the components give. Incomplete if one of them has no value. */
  reference: { value: number; complete: boolean } | null;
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
  createdAt?: string;
  consumedAt?: string | null;
  /** The saved meal it was logged with. */
  mealId?: string | null;
  mealName?: string | null;
  loggedQuantity?: { value: number; unit: string } | null;
}
export interface EntryDraft {
  foodId: string | null;
  amount: number | null;
  inPieces: boolean;
  day: string;
  time: string;
  estimated: boolean;
  notes: string;
  refresh: boolean;
}
export interface Summary {
  day: string;
  count: number;
  totals: Macros;
  completeness: string;
  confidence: string;
  partial: boolean;
  /** The target that applied on this day; missing from an older server. */
  targets?: Goals;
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
export const today = () => calendarDay();
export const formatDay = formatDate;
export const fmt = formatNumber;
export const macroLabels = {
  protein: "Protein",
  carbs: "Carbs",
  fat: "Fat",
} as const;

export { formatCalories as kcal } from "../../shared/format.ts";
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

export function searchMatches(food: Food, query: string) {
  const haystack = normalizeSearch(
    [food.name, food.brand, food.category].join(" "),
  );
  return normalizeSearch(query)
    .split(" ")
    .every((term) => haystack.includes(term));
}
export const loggable = (food: Food) =>
  !!food.unit && Object.values(food.macros).every((value) => value != null);

/** The recorded meal time as HH:MM in the account calendar, or an empty string. */
export const mealTime = (consumedAt?: string | null) =>
  consumedAt
    ? new Intl.DateTimeFormat("sv-SE", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: accountTimezone.value,
      }).format(new Date(consumedAt))
    : "";
/**
 * Entries logged as one meal belong together: they were created at once. Two
 * meals of one plan share that time, so their entries can be mixed up.
 */
export function entryGroups(entries: readonly Entry[]) {
  const groups: { key: string; name: string | null; entries: Entry[] }[] = [];
  for (const entry of entries) {
    const key = entry.mealId ? entry.mealId + "/" + entry.createdAt : entry.id;
    const group = entry.mealId && groups.find((group) => group.key === key);
    if (group) group.entries.push(entry);
    else
      groups.push({
        key,
        name: entry.mealId ? (entry.mealName ?? "Meal") : null,
        entries: [entry],
      });
  }
  return groups;
}
export const piecesOf = (entry: Entry) =>
  entry.loggedQuantity?.unit === "piece" ? entry.loggedQuantity.value : null;
export function entryAmount(entry: Entry) {
  const base = fmt(entry.quantity) + " " + entry.unit;
  const pieces = piecesOf(entry);
  return pieces === null
    ? base
    : fmt(pieces) + (pieces === 1 ? " piece" : " pieces") + " · " + base;
}
/** Only what the person changed, so untouched details keep their stored value. */
export function entryChange(before: EntryDraft, after: EntryDraft) {
  const change: Record<string, unknown> = {};
  const measured =
    after.foodId !== before.foodId ||
    after.amount !== before.amount ||
    after.inPieces !== before.inPieces;
  if (after.foodId !== before.foodId) change.foodId = after.foodId;
  if (measured) change[after.inPieces ? "pieces" : "quantity"] = after.amount;
  if (measured || after.estimated !== before.estimated)
    change.estimated = after.estimated;
  if (after.day !== before.day) change.day = after.day;
  // Moving an entry clears its time unless the new day comes with one.
  if (after.time !== before.time || after.day !== before.day)
    change.time = after.time || null;
  if (after.notes !== before.notes) change.notes = after.notes;
  if (after.refresh) change.refreshMacros = true;
  return Object.keys(change).length ? change : null;
}
