/**
 * Scales a meal to a calorie and macro target. Pure and free of imports,
 * because the web app uses the types and defaults as well.
 */
export type Macro = "kcal" | "protein" | "carbs" | "fat";
export type Values = Record<Macro, number>;
export const mealModes = ["fixed", "flexible", "follows"] as const;
export type MealMode = (typeof mealModes)[number];
export const maxItems = 20;
/** The search takes about 35 ms for six flexible ingredients and grows fast. */
export const maxFlexible = 6;

export type FitItem = {
  /** Per 100 g or ml. */
  macros: Values;
  quantity: number;
} & (
  | { mode: "fixed" }
  | { mode: "flexible"; minimum: number; maximum: number; step: number }
  /** Keeps its ratio to the flexible ingredient at this index. */
  | { mode: "follows"; follows: number }
);
export type FitStatus = "fits" | "below" | "above" | "no_calories_left";

const keys = ["kcal", "protein", "carbs", "fat"] as const;
// Deviations are compared in calories. Too much protein matters least.
const energy: Values = { kcal: 1, protein: 4, carbs: 4, fat: 9 };
const below: Values = { kcal: 6, protein: 3, carbs: 1, fat: 1 };
const above: Values = { kcal: 6, protein: 0.5, carbs: 1, fat: 2 };
/** Small pull towards the saved recipe, decides between equally good results. */
const keepRecipe = 0.0004;
const jumps = [-16, -8, -4, -2, -1, 1, 2, 4, 8, 16];

/** Removes the noise of adding up steps such as 0.1. */
const clean = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

export const mealTotals = (
  items: readonly { macros: Values }[],
  amounts: readonly number[],
) =>
  Object.fromEntries(
    keys.map((key) => [
      key,
      items.reduce(
        (sum, item, index) => sum + (item.macros[key] * amounts[index]) / 100,
        0,
      ),
    ]),
  ) as Values;

/**
 * Searches the allowed steps from the saved amounts and takes the best move of
 * one or two ingredients until none improves the result. The same input always
 * gives the same amounts. They are close to the best ones, not proven to be.
 */
export function fitMeal(items: readonly FitItem[], target: Values) {
  const free = items.flatMap((item, index) =>
    item.mode === "flexible" ? [{ ...item, index }] : [],
  );
  const quantities = (chosen: number[]) =>
    items.map((item, index) => {
      if (item.mode === "fixed") return item.quantity;
      const lead = item.mode === "follows" ? item.follows : index;
      const at = free.findIndex((entry) => entry.index === lead);
      return item.mode === "follows"
        ? (item.quantity * chosen[at]) / free[at].quantity
        : chosen[at];
    });
  const scale = Math.max(target.kcal, 200);
  const cost = (chosen: number[]) => {
    const sums = mealTotals(items, quantities(chosen));
    let result = 0;
    for (const key of keys) {
      const off = ((sums[key] - target[key]) * energy[key]) / scale;
      result += (off < 0 ? below : above)[key] * off * off;
    }
    free.forEach((item, at) => {
      const moved =
        (chosen[at] - item.quantity) / (item.maximum - item.minimum);
      result += keepRecipe * moved * moved;
    });
    return result;
  };

  let chosen = free.map((item) => {
    const start = Math.round((item.quantity - item.minimum) / item.step);
    return (
      item.minimum + Math.min(lastStep(item), Math.max(0, start)) * item.step
    );
  });
  let best = cost(chosen);
  for (let round = 0; round < 200; round++) {
    let next: number[] | undefined;
    const attempt = (moves: [at: number, steps: number][]) => {
      const candidate = [...chosen];
      for (const [at, steps] of moves) {
        candidate[at] += steps * free[at].step;
        if (
          candidate[at] < free[at].minimum - 1e-9 ||
          candidate[at] > free[at].maximum + 1e-9
        )
          return;
      }
      const value = cost(candidate);
      if (value < best - 1e-12) {
        best = value;
        next = candidate;
      }
    };
    for (let at = 0; at < free.length; at++)
      for (const steps of jumps) {
        attempt([[at, steps]]);
        for (let other = at + 1; other < free.length; other++)
          for (const more of jumps)
            attempt([
              [at, steps],
              [other, more],
            ]);
      }
    if (!next) break;
    chosen = next;
  }
  const amounts = quantities(chosen.map(clean));
  return { amounts, totals: mealTotals(items, amounts), cost: best };
}

const lastStep = (item: { minimum: number; maximum: number; step: number }) =>
  Math.floor((item.maximum - item.minimum) / item.step + 1e-9);

/** The amount of an ingredient that follows another one, as it can be weighed. */
export const roundFollower = (amount: number) =>
  amount < 10 ? Math.round(amount * 10) / 10 : Math.round(amount);

/** Within 50 kcal or 3% of the target counts as a fit. */
export const kcalTolerance = (target: number) => Math.max(50, target * 0.03);

/** Fits a meal, rounds what can be weighed and says how good the result is. */
export function describeFit(items: readonly FitItem[], target: Values) {
  const fitted =
    target.kcal > 0
      ? fitMeal(items, target)
      : { amounts: items.map((item) => item.quantity), cost: 0 };
  const amounts = fitted.amounts.map((amount, index) => {
    return items[index].mode === "follows" && target.kcal > 0
      ? roundFollower(amount)
      : amount;
  });
  const totals = mealTotals(items, amounts);
  const difference = Object.fromEntries(
    keys.map((key) => [key, totals[key] - target[key]]),
  ) as Values;
  const status: FitStatus =
    target.kcal <= 0
      ? "no_calories_left"
      : Math.abs(difference.kcal) <= kcalTolerance(target.kcal)
        ? "fits"
        : difference.kcal < 0
          ? "below"
          : "above";
  const limits = items.map((item, index) => {
    if (item.mode !== "flexible" || status === "no_calories_left") return null;
    const steps = Math.round((amounts[index] - item.minimum) / item.step);
    return steps <= 0
      ? ("minimum" as const)
      : steps >= lastStep(item)
        ? ("maximum" as const)
        : null;
  });
  const kcalOf = (index: number) =>
    (items[index].macros.kcal * amounts[index]) / 100;
  const fixed = items.flatMap((item, index) =>
    item.mode === "fixed" && kcalOf(index) > 0
      ? [{ index, kcal: kcalOf(index) }]
      : [],
  );
  const fixedKcal = fixed.reduce((sum, item) => sum + item.kcal, 0);
  return {
    status,
    amounts,
    totals,
    difference,
    limits,
    /** The fixed ingredients, if they alone exceed the target. */
    exceeding:
      status === "above" && fixedKcal > target.kcal
        ? fixed.sort((a, b) => b.kcal - a.kcal)
        : [],
    cost: fitted.cost,
  };
}

export type MealRule =
  | { mode: "fixed" }
  | { mode: "flexible"; minimum: number; maximum: number; step: number };

/** Half to one and a half times the amount, in steps that can be weighed. */
export function defaultRange(quantity: number, piece?: number | null) {
  const step =
    piece ||
    (quantity <= 60 ? 1 : quantity <= 200 ? 5 : quantity <= 600 ? 10 : 50);
  const minimum = Math.min(
    clean(Math.round((quantity * 0.5) / step) * step),
    quantity,
  );
  let maximum = clean(Math.round((quantity * 1.5) / step) * step);
  while (maximum < quantity || maximum <= minimum)
    maximum = clean(maximum + step);
  return { minimum, maximum: Math.min(maximum, 100_000), step };
}

/** The rules of a meal made from logged food. `piece` is the size of one. */
export function defaultRules(
  items: readonly { quantity: number; kcal: number; piece?: number | null }[],
): MealRule[] {
  const flexible = new Set(
    items
      .map((item, index) => ({ index, kcal: item.kcal }))
      .sort((a, b) => b.kcal - a.kcal || a.index - b.index)
      .slice(0, maxFlexible)
      .map((item) => item.index),
  );
  return items.map((item, index) =>
    flexible.has(index)
      ? { mode: "flexible", ...defaultRange(item.quantity, item.piece) }
      : { mode: "fixed" },
  );
}
