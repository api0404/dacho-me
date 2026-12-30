import type { Food } from "../nutrition/types.ts";
import { DEFAULT_QUICK_FOODS, type QuickFoodChoice } from "./layout.ts";

const withoutDetails = (name: string) =>
  name
    .replace(/\s+[–—-]\s+.*$/u, "")
    .replace(/\s*\([^)]*\)/gu, "")
    .trim() || name;

/** What was logged most in the last 30 days. Favorites fill the places left over. */
export function quickFoods<
  T extends Pick<Food, "name" | "unit" | "favorite" | "uses">,
>(foods: readonly T[], count = DEFAULT_QUICK_FOODS): T[] {
  return foods
    .filter((food) => food.unit && (food.uses || food.favorite))
    .sort(
      (a, b) =>
        (b.uses ?? 0) - (a.uses ?? 0) ||
        Number(b.favorite) - Number(a.favorite) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, count);
}

/** The foods a card shows. A fixed list keeps its order and skips deleted foods. */
export function chosenFoods<
  T extends Pick<Food, "id" | "name" | "unit" | "favorite" | "uses">,
>(foods: readonly T[], choice?: QuickFoodChoice): T[] {
  if (choice?.source !== "fixed" || !choice.foodIds?.length)
    return quickFoods(foods, choice?.count);
  const byId = new Map(foods.map((food) => [food.id, food]));
  return choice.foodIds.flatMap((id) => {
    const food = byId.get(id);
    return food?.unit ? [food] : [];
  });
}

/** Drops brand and details, unless another food would then read the same. */
export function shortFoodName(
  name: string,
  foods: readonly Pick<Food, "name">[],
) {
  const short = withoutDetails(name);
  return foods.some(
    (food) => food.name !== name && withoutDetails(food.name) === short,
  )
    ? name
    : short;
}
