import {
  defaultRange,
  defaultRules,
  maxFlexible,
  type Effort,
  type MacroType,
  type MealMode,
  type Values,
} from "../../../../server/src/domains/nutrition/meal-fit.ts";
import type { Entry, Food, Macros } from "./types.ts";

export interface MealItem {
  position: number;
  foodId: string;
  name: string;
  brand: string;
  /** The unit of the amounts. The food may have another one by now. */
  unit: "g" | "ml";
  foodUnit: "g" | "ml" | null;
  amountPerPiece: number | null;
  macros: Macros;
  quantity: number;
  mode: MealMode;
  minimum: number | null;
  maximum: number | null;
  step: number | null;
  follows: number | null;
}
export interface Meal {
  id: string;
  name: string;
  notes: string;
  effort: Effort;
  revision: string;
  items: MealItem[];
  /** Of the saved amounts. Null when an ingredient cannot be calculated. */
  totals: Values | null;
  /** The macro it is rich in, or null. */
  macroType: MacroType | null;
}
export const effortLabels: Record<Effort, string> = {
  quick: "Quick",
  normal: "Normal",
  elaborate: "Elaborate",
};
export const macroTypeLabels: Record<MacroType, string> = {
  protein: "High protein",
  carbs: "High carb",
  fat: "High fat",
};
export { maxFlexible, type Effort, type MacroType, type Values };
export { maxItems } from "../../../../server/src/domains/nutrition/meal-fit.ts";

const complete = (macros: Macros) =>
  Object.values(macros).every((value) => value != null);

/** Why a meal cannot be suggested or logged until it is edited. */
export function mealProblem(meal: Meal) {
  for (const item of meal.items) {
    if (item.foodUnit !== item.unit)
      return `${item.name} is now measured in ${item.foodUnit ?? "no unit"} instead of ${item.unit}. Edit the meal and enter its amount again.`;
    if (!complete(item.macros))
      return `${item.name} needs all four nutrition values. Complete it in Foods.`;
  }
}

/** An ingredient in the editor. `key` stays when others are removed. */
export interface DraftItem {
  key: string;
  foodId: string;
  name: string;
  unit: "g" | "ml";
  /** The food changed its unit, so its old amount says nothing. */
  unitChanged: boolean;
  quantity: number | null;
  /** The last amount, to notice whether the limits are still its defaults. */
  basis: number | null;
  mode: MealMode;
  minimum: number | null;
  maximum: number | null;
  step: number | null;
  /** Key of the ingredient this one scales with. */
  follows: string;
}
export interface MealDraft {
  name: string;
  notes: string;
  effort: Effort;
  items: DraftItem[];
}
const noRange = { minimum: null, maximum: null, step: null };

export function draftFromMeal(meal?: Meal): MealDraft {
  const keys = meal?.items.map(() => crypto.randomUUID()) ?? [];
  return {
    name: meal?.name ?? "",
    notes: meal?.notes ?? "",
    effort: meal?.effort ?? "normal",
    items:
      meal?.items.map((item, index) => {
        const unitChanged = item.foodUnit !== item.unit;
        return {
          key: keys[index],
          foodId: item.foodId,
          name: item.name,
          unit: item.foodUnit ?? item.unit,
          unitChanged,
          mode: item.mode,
          follows: item.follows === null ? "" : keys[item.follows],
          ...(unitChanged
            ? { quantity: null, basis: null, ...noRange }
            : {
                quantity: item.quantity,
                basis: item.quantity,
                minimum: item.minimum,
                maximum: item.maximum,
                step: item.step,
              }),
        };
      }) ?? [],
  };
}

/** Why a logged entry cannot become part of a meal. */
export function entryProblem(entry: Entry, food?: Food) {
  if (!entry.foodId || !food) return "No food profile";
  if (!entry.quantity) return "No amount";
  if (!complete(food.macros))
    return "Its food has no complete nutrition values";
  if (food.unit !== entry.unit)
    return `Its food is now measured in ${food.unit ?? "no unit"}`;
}

/** The start of a meal from logged food, with the same defaults as over MCP. */
export function draftFromEntries(
  entries: readonly Entry[],
  foods: ReadonlyMap<string, Food>,
): MealDraft {
  const logged = entries.flatMap((entry) => {
    const food = foods.get(entry.foodId ?? "");
    return food && !entryProblem(entry, food)
      ? [{ food, quantity: entry.quantity!, entry }]
      : [];
  });
  const rules = defaultRules(
    logged.map(({ food, quantity, entry }) => ({
      quantity,
      kcal: (food.macros.kcal! * quantity) / 100,
      piece:
        entry.loggedQuantity?.unit === "piece" ? food.amountPerPiece : null,
    })),
  );
  return {
    name: "",
    notes: "",
    effort: "normal",
    items: logged.map(({ food, quantity }, index) => ({
      ...newItem(food, quantity, false),
      ...rules[index],
    })),
  };
}

export function newItem(
  food: Food,
  quantity: number,
  flexible: boolean,
): DraftItem {
  return {
    key: crypto.randomUUID(),
    foodId: food.id,
    name: food.name,
    unit: food.unit!,
    unitChanged: false,
    quantity,
    basis: quantity,
    mode: flexible ? "flexible" : "fixed",
    ...(flexible ? defaultRange(quantity) : noRange),
    follows: "",
  };
}

/** Sets an amount. Limits that nobody changed keep fitting to it. */
export function setQuantity(item: DraftItem, quantity: number | null) {
  item.quantity = quantity;
  if (!quantity) return;
  const before = item.basis === null ? noRange : defaultRange(item.basis);
  if (
    item.mode === "flexible" &&
    item.minimum === before.minimum &&
    item.maximum === before.maximum &&
    item.step === before.step
  )
    Object.assign(item, defaultRange(quantity));
  item.basis = quantity;
}

export const flexibleItems = (items: readonly DraftItem[], except?: string) =>
  items.filter((item) => item.mode === "flexible" && item.key !== except);

export function setMode(items: DraftItem[], item: DraftItem, mode: MealMode) {
  item.mode = mode;
  Object.assign(
    item,
    mode === "flexible" && item.quantity
      ? defaultRange(item.quantity)
      : noRange,
  );
  item.follows =
    mode === "follows" ? (flexibleItems(items, item.key)[0]?.key ?? "") : "";
  releaseFollowers(items);
}
/** What scaled with an ingredient that is gone or no longer flexible stays fixed. */
export function releaseFollowers(items: DraftItem[]) {
  const leads = new Set(flexibleItems(items).map((item) => item.key));
  for (const item of items)
    if (item.mode === "follows" && !leads.has(item.follows)) {
      item.mode = "fixed";
      item.follows = "";
    }
}

/** The request body of a draft, or the reason why it cannot be saved yet. */
export function mealRequest(draft: MealDraft) {
  if (!draft.items.length) return { problem: "Add at least one ingredient." };
  if (flexibleItems(draft.items).length > maxFlexible)
    return {
      problem: `At most ${maxFlexible} ingredients can be flexible. Set the others to “Always this amount”.`,
    };
  for (const item of draft.items) {
    if (!item.quantity)
      return { problem: `Enter the amount of ${item.name} in ${item.unit}.` };
    if (item.mode !== "flexible") continue;
    if (item.minimum === null || !item.maximum || !item.step)
      return { problem: `Enter the limits and steps of ${item.name}.` };
    if (item.maximum <= item.minimum)
      return {
        problem: `The maximum of ${item.name} must be above its minimum.`,
      };
    if (item.quantity < item.minimum || item.quantity > item.maximum)
      return {
        problem: `The amount of ${item.name} must lie between its minimum and maximum.`,
      };
  }
  return {
    body: {
      name: draft.name,
      notes: draft.notes,
      effort: draft.effort,
      items: draft.items.map(
        ({
          foodId,
          unit,
          quantity,
          mode,
          minimum,
          maximum,
          step,
          follows,
        }) => ({
          foodId,
          unit,
          quantity,
          mode,
          ...(mode === "flexible" && { minimum, maximum, step }),
          ...(mode === "follows" && {
            follows: draft.items.findIndex((item) => item.key === follows),
          }),
        }),
      ),
    },
  };
}
