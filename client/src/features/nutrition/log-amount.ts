import { formatCalories, formatNumber } from "../../shared/format.ts";
import type { Food } from "./types.ts";

/** An amount in the food's own unit (g or ml), or counted in pieces. */
export interface Amount {
  unit: "base" | "piece";
  value: number;
}
type Portioned = Pick<
  Food,
  "unit" | "amountPerPiece" | "portions" | "typical" | "macros"
>;

const pieceWords =
  /^(?:x|st|stk|stck|stuck|stuecke?|stucke|pcs?|pieces?|piece)$/;
// Only units of the same kind: grams never become milliliters.
const baseUnits: Record<string, readonly [unit: "g" | "ml", factor: number]> = {
  g: ["g", 1],
  gr: ["g", 1],
  gram: ["g", 1],
  grams: ["g", 1],
  gramm: ["g", 1],
  dag: ["g", 10],
  deka: ["g", 10],
  kg: ["g", 1000],
  kilo: ["g", 1000],
  ml: ["ml", 1],
  milliliter: ["ml", 1],
  cl: ["ml", 10],
  dl: ["ml", 100],
  l: ["ml", 1000],
  liter: ["ml", 1000],
  litre: ["ml", 1000],
};
const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const valid = (amount: Amount) =>
  amount.value >= 0.01 &&
  amount.value <= (amount.unit === "piece" ? 1000 : 100_000);

/**
 * What a typed amount can mean. A bare number is both pieces and grams, so both
 * come back and neither is a default. `problem` explains an empty list.
 */
export function readAmount(
  text: string,
  food: Pick<Food, "unit">,
): { options: Amount[]; problem?: string } {
  const typed = text.trim().toLowerCase();
  if (!typed) return { options: [] };
  const match = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*(\p{Letter}*)\.?$/u.exec(typed);
  if (!match)
    return { options: [], problem: "Enter a number, such as 150 or 2." };
  const value = Number(match[1].replace(",", "."));
  const word = match[2].normalize("NFKD").replace(/\p{Diacritic}/gu, "");
  // "1.000" is one or a thousand, depending on where someone grew up.
  const values = /^[1-9]\d{0,2}[.,]\d{3}$/.test(match[1])
    ? [value, round(value * 1000)]
    : [value];
  let options: Amount[];
  if (!word)
    options = [
      { unit: "piece", value },
      ...values.map((item) => ({ unit: "base" as const, value: item })),
    ];
  else if (pieceWords.test(word)) options = [{ unit: "piece", value }];
  else {
    const unit = baseUnits[word];
    if (!unit)
      return {
        options: [],
        problem: "Unknown unit. Use " + food.unit + " or pieces.",
      };
    if (unit[0] !== food.unit)
      return {
        options: [],
        problem: "This food is measured in " + food.unit + ".",
      };
    options = values.map((item) => ({
      unit: "base",
      value: round(item * unit[1]),
    }));
  }
  options = options.filter(valid);
  return options.length
    ? { options }
    : { options, problem: "This amount is outside the allowed range." };
}

/** Grams or milliliters, or null while the size of a piece is unknown. */
export function baseAmount(
  food: Pick<Food, "amountPerPiece">,
  amount: Amount,
  statedSize?: number | null,
) {
  if (amount.unit === "base") return amount.value;
  const size = food.amountPerPiece ?? statedSize;
  return size ? round(amount.value * size) : null;
}
export const caloriesOf = (food: Pick<Food, "macros">, quantity: number) =>
  ((food.macros.kcal ?? 0) * quantity) / 100;

/** The amount in grams or milliliters if it can be logged, otherwise null. */
export function loggedQuantity(
  food: Pick<Food, "amountPerPiece">,
  amount: Amount | undefined,
) {
  const value = amount ? baseAmount(food, amount) : null;
  return value !== null && value >= 0.01 && value <= 100_000 ? value : null;
}

const sameAmount = (a: Amount, b: Amount) =>
  a.unit === b.unit && a.value === b.value;
/** Amounts this food was logged with, then its own profile. Nothing is made up. */
export function usualAmounts(food: Portioned): Amount[] {
  const amounts: Amount[] = [];
  const add = (amount: Amount) => {
    if (
      amounts.length < 4 &&
      baseAmount(food, amount) !== null &&
      !amounts.some((item) => sameAmount(item, amount))
    )
      amounts.push(amount);
  };
  for (const portion of food.portions ?? [])
    add(
      "pieces" in portion
        ? { unit: "piece", value: portion.pieces }
        : { unit: "base", value: portion.quantity },
    );
  if (food.typical) add({ unit: "base", value: food.typical });
  if (food.amountPerPiece) add({ unit: "piece", value: 1 });
  return amounts.sort((a, b) => baseAmount(food, a)! - baseAmount(food, b)!);
}

export const amountText = (amount: Amount, food: Pick<Food, "unit">) =>
  formatNumber(amount.value, 2) +
  (amount.unit === "base"
    ? " " + food.unit
    : amount.value === 1
      ? " piece"
      : " pieces");
/** "2 pieces ≈ 120 g", or only "150 g". */
export function fullAmount(
  amount: Amount,
  food: Pick<Food, "unit" | "amountPerPiece">,
  statedSize?: number | null,
) {
  const base = baseAmount(food, amount, statedSize);
  return amount.unit === "base" || base === null
    ? amountText(amount, food)
    : amountText(amount, food) +
        " ≈ " +
        formatNumber(base, 2) +
        " " +
        food.unit;
}

/**
 * Why an amount needs a second look, or undefined. It is compared with what is
 * usual for this food; without any history only very large amounts stand out.
 */
export function unusualAmount(food: Portioned, quantity: number) {
  const usual = Math.max(
    0,
    ...(food.portions ?? []).map((portion) =>
      "pieces" in portion
        ? portion.pieces * (food.amountPerPiece ?? 0)
        : portion.quantity,
    ),
    food.typical ?? 0,
  );
  const calories = caloriesOf(food, quantity);
  if (usual && quantity > usual * 3)
    return (
      "You usually log up to " + formatNumber(usual) + " " + food.unit + "."
    );
  if (!usual && quantity > 1000)
    return "That is more than " + formatNumber(1000) + " " + food.unit + ".";
  if (calories > 2000)
    return "That is " + formatCalories(calories) + " kcal at once.";
  return undefined;
}

/** What can be said about one entry besides its amount. */
export type AddDetails = { time?: string; estimated?: boolean };

/** The booking request. Pieces are an estimate, because their size is an average. */
export function entryRequest(
  food: Pick<Food, "id" | "amountPerPiece">,
  amount: Amount,
  day: string,
  statedSize?: number | null,
) {
  return amount.unit === "base"
    ? { day, foodId: food.id, quantity: amount.value }
    : {
        day,
        foodId: food.id,
        pieces: amount.value,
        amountPerPiece: food.amountPerPiece ?? statedSize,
        estimated: true,
      };
}
