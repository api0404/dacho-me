import {
  baseAmount,
  usualAmounts,
  type Amount,
} from "../nutrition/log-amount.ts";
import type { Food } from "../nutrition/types.ts";

const SHORTCUTS = 5;
const withoutDetails = (name: string) =>
  name
    .replace(/\s+[–—-]\s+.*$/u, "")
    .replace(/\s*\([^)]*\)/gu, "")
    .trim() || name;

/** What was logged most in the last 30 days. Favorites fill the places left over. */
export function quickFoods<
  T extends Pick<Food, "name" | "unit" | "favorite" | "uses">,
>(foods: readonly T[]): T[] {
  return foods
    .filter((food) => food.unit && (food.uses || food.favorite))
    .sort(
      (a, b) =>
        (b.uses ?? 0) - (a.uses ?? 0) ||
        Number(b.favorite) - Number(a.favorite) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, SHORTCUTS);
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

/** The amount logged most often, then the food's own profile. */
export function firstAmount(
  food: Pick<
    Food,
    "unit" | "amountPerPiece" | "portions" | "typical" | "macros" | "suggested"
  >,
): Amount | undefined {
  const portion = food.portions?.[0];
  const logged: Amount | undefined =
    portion &&
    ("pieces" in portion
      ? { unit: "piece", value: portion.pieces }
      : { unit: "base", value: portion.quantity });
  if (logged && baseAmount(food, logged) !== null) return logged;
  if (food.suggested) return { unit: "base", value: food.suggested };
  return usualAmounts(food)[0];
}
