import {
  defaultRange,
  efforts,
  mealTotals,
  missesOf,
  piecesIn,
  planItems,
  planRange,
  roundFollower,
  type Effort,
  type PlanItem as SharedItem,
  type Values,
} from "../../../../server/src/domains/nutrition/meal-fit.ts";
import {
  draftFromMeal,
  newItem,
  type DraftItem,
  type Meal,
  type MealDraft,
} from "./meals.ts";
import { fmt, type Food } from "./types.ts";

/** One food of an open plan. The amount is null while its field is empty. */
export type PlanItem = Omit<SharedItem, "quantity"> & {
  quantity: number | null;
};
export interface PlanMeal {
  mealId: string;
  name: string;
}
export interface Plan {
  /** One saved meal, or two that are eaten together. */
  meals: PlanMeal[];
  name: string;
  good: boolean;
  /** What is not good enough, in plain words. */
  misses: string[];
  items: PlanItem[];
  totals: Values;
}
export interface Suggestions {
  target: Values;
  /** Why there are no plans, if it is not about the meals. */
  note?: string;
  plans: Plan[];
  skipped: { mealId: string; name: string | null; reason: string }[];
}
export const maxPlanItems = 60;

/** What the person said about one day. It starts over on the next one. */
export interface PlanOptions {
  day: string;
  /** With the one that is suggested. */
  mealsLeft: number;
  plannedKcal: number | null;
  target: number | null;
  effort: Effort | "";
  excluded: string[];
}
export const planOptions = (day: string): PlanOptions => ({
  day,
  mealsLeft: 1,
  plannedKcal: null,
  target: null,
  effort: "",
  excluded: [],
});
export function restoreOptions(value: unknown, day: string): PlanOptions {
  const saved = value as Partial<PlanOptions> | null;
  const initial = planOptions(day);
  if (!saved || typeof saved !== "object" || saved.day !== day) return initial;
  const calories = (kcal: unknown) =>
    typeof kcal === "number" && kcal > 0 && kcal <= 20_000 ? kcal : null;
  return {
    day,
    mealsLeft: [1, 2, 3, 4, 5].includes(saved.mealsLeft!)
      ? saved.mealsLeft!
      : 1,
    plannedKcal: calories(saved.plannedKcal),
    target: calories(saved.target),
    effort: efforts.includes(saved.effort as Effort) ? saved.effort! : "",
    excluded: Array.isArray(saved.excluded)
      ? saved.excluded.filter((id) => typeof id === "string").slice(0, 100)
      : [],
  };
}
/** The day and what the meal should have. Other days have no options. */
export const goalRequest = (day: string, options: PlanOptions) =>
  options.day !== day
    ? { day }
    : options.target
      ? { day, target: options.target }
      : {
          day,
          mealsLeft: options.mealsLeft,
          ...(options.plannedKcal && { plannedKcal: options.plannedKcal }),
        };
export const suggestRequest = (options: PlanOptions) => ({
  ...goalRequest(options.day, options),
  ...(options.effort && { effort: options.effort }),
  ...(options.excluded.length && { excludeFoodIds: options.excluded }),
});

export const planTotals = (items: readonly PlanItem[]) =>
  mealTotals(
    items,
    items.map((item) => item.quantity ?? 0),
  );
export function planMisses(items: readonly PlanItem[], target: Values) {
  const totals = planTotals(items);
  return missesOf(
    Object.fromEntries(
      Object.entries(totals).map(([key, value]) => [
        key,
        value - target[key as keyof Values],
      ]),
    ) as Values,
  );
}

const pieceText = (pieces: number) =>
  fmt(pieces) + (pieces === 1 ? " piece" : " pieces");
/** "3 pieces · 51 g", "≈ 1.9 pieces · 115 g" or only "200 g". */
export function planAmount(
  item: Pick<PlanItem, "quantity" | "unit" | "amountPerPiece">,
) {
  const quantity = item.quantity ?? 0,
    size = item.amountPerPiece;
  const base = fmt(quantity) + " " + item.unit;
  if (!size || !quantity) return base;
  const exact = piecesIn(quantity, size);
  return (
    (exact === null
      ? "≈ " + pieceText(Math.round((quantity / size) * 10) / 10)
      : pieceText(exact)) +
    " · " +
    base
  );
}
/** Whether an amount is a count, so that it is entered in pieces first. */
export const countedItem = (item: PlanItem) =>
  piecesIn(item.quantity ?? 0, item.amountPerPiece) !== null;

/** Sets an amount by hand, which locks it. What scales with it follows. */
export const setAmount = (
  items: readonly PlanItem[],
  index: number,
  quantity: number | null,
): PlanItem[] =>
  items.map((item, at) =>
    at === index
      ? { ...item, quantity, locked: true }
      : item.follows === index && !item.locked && quantity !== null
        ? {
            ...item,
            quantity: roundFollower(
              (item.savedQuantity * quantity) / items[index].savedQuantity,
            ),
          }
        : item,
  );

/** An amount without a range of its own gets one, so that it can move. */
export const toggleLock = (
  items: readonly PlanItem[],
  index: number,
): PlanItem[] =>
  items.map((item, at) => {
    if (at !== index) return item;
    const { quantity } = item;
    return !item.locked || item.range || item.follows !== null || !quantity
      ? { ...item, locked: !item.locked }
      : {
          ...item,
          locked: false,
          range: planRange(
            quantity,
            defaultRange(
              quantity,
              countedItem(item) ? item.amountPerPiece : null,
            ),
          ),
        };
  });

/** Removes a food. What scaled with it keeps its amount. */
export const removeItem = (
  items: readonly PlanItem[],
  index: number,
): PlanItem[] =>
  items.flatMap((item, at) =>
    at === index
      ? []
      : [
          item.follows === index
            ? { ...item, follows: null, locked: true }
            : item.follows !== null && item.follows > index
              ? { ...item, follows: item.follows - 1 }
              : item,
        ],
  );

/** A food chosen by hand, with its usual amount. */
function chosen(food: Food, mealId: string | null): PlanItem {
  const quantity = food.suggested ?? food.typical ?? food.amountPerPiece ?? 100;
  return {
    foodId: food.id,
    name: food.name,
    unit: food.unit!,
    macros: food.macros as Values,
    amountPerPiece: food.amountPerPiece ?? null,
    quantity,
    savedQuantity: quantity,
    range: null,
    follows: null,
    snack: false,
    mealId,
    locked: true,
  };
}
/** `mealId` is the meal it is logged under, or null for none. */
export const addItem = (
  items: readonly PlanItem[],
  food: Food,
  mealId: string | null,
) => [...items, chosen(food, mealId)];
export const swapItem = (
  items: readonly PlanItem[],
  index: number,
  food: Food,
): PlanItem[] =>
  items.map((item, at) =>
    at === index
      ? chosen(food, item.mealId)
      : item.follows === index
        ? { ...item, follows: null, locked: true }
        : item,
  );

/** Something is left that "Adjust the rest" can move. */
export const adjustable = (items: readonly PlanItem[]) =>
  items.some((item) => !item.locked && item.range);
export const readyItems = (items: readonly PlanItem[]) =>
  items.every((item) => item.quantity !== null) &&
  items.some((item) => item.quantity! > 0);

export const adjustRequest = (items: readonly PlanItem[]) =>
  items.map(
    ({
      foodId,
      unit,
      quantity,
      savedQuantity,
      range,
      follows,
      snack,
      mealId,
      locked,
    }) => ({
      foodId,
      unit,
      quantity,
      savedQuantity,
      range,
      follows,
      snack,
      mealId,
      locked,
    }),
  );
export const logRequest = (items: readonly PlanItem[]) =>
  items.map(({ foodId, unit, quantity, amountPerPiece, mealId }) => ({
    foodId,
    unit,
    quantity,
    pieces: piecesIn(quantity ?? 0, amountPerPiece),
    mealId,
  }));

/** A saved meal as it is, for example from Quick add. */
export const planFromMeal = (
  meal: Meal,
): Pick<Plan, "meals" | "name" | "items"> => ({
  meals: [{ mealId: meal.id, name: meal.name }],
  name: meal.name,
  items: planItems(meal.items, meal.id),
});

/** The foods of a plan by meal, with their index. What two meals share is last. */
export function planGroups(
  meals: readonly PlanMeal[],
  items: readonly PlanItem[],
) {
  const rows = items.map((item, index) => ({ item, index }));
  if (meals.length < 2) return [{ mealId: null, name: "", rows }];
  const shared = rows.filter(
    ({ item }) => !meals.some((meal) => meal.mealId === item.mealId),
  );
  return [
    ...meals.map(({ mealId, name }) => ({
      mealId,
      name,
      rows: rows.filter(({ item }) => item.mealId === mealId),
    })),
    {
      mealId: null,
      name: shared.every(({ item }) => item.snack) ? "Snacks" : "With both",
      rows: shared,
    },
  ].filter((group) => group.rows.length);
}

/**
 * The editor for a meal with its foods of a plan. Foods that the meal had keep
 * their rules, and suggested snacks are not part of it.
 */
export function draftFromPlan(
  items: readonly PlanItem[],
  foods: ReadonlyMap<string, Food>,
  meal?: Meal,
): MealDraft {
  const draft = draftFromMeal(meal);
  const rules = [...draft.items];
  const kept: DraftItem[] = [];
  for (const { foodId, quantity, snack } of items) {
    if (snack || !quantity) continue;
    const at = rules.findIndex((item) => item.foodId === foodId);
    const food = foods.get(foodId);
    if (at >= 0) {
      const [item] = rules.splice(at, 1);
      kept.push({
        ...item,
        quantity,
        basis: quantity,
        ...(item.mode === "flexible" && {
          minimum: Math.min(item.minimum ?? quantity, quantity),
          maximum: Math.max(item.maximum ?? quantity, quantity),
        }),
      });
    } else if (food) kept.push(newItem(food, quantity, false));
  }
  const leads = new Set(kept.map((item) => item.key));
  return {
    ...draft,
    items: kept.map((item) =>
      item.mode === "follows" && !leads.has(item.follows)
        ? { ...item, mode: "fixed" as const, follows: "" }
        : item,
    ),
  };
}
