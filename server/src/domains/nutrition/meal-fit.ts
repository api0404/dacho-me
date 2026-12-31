/**
 * Calculates the amounts of a meal for a calorie and macro target. Pure and
 * free of imports, because the web app uses the types and rules as well.
 */
export type Macro = "kcal" | "protein" | "carbs" | "fat";
export type Values = Record<Macro, number>;
export const mealModes = ["fixed", "flexible", "follows"] as const;
export type MealMode = (typeof mealModes)[number];
export const maxItems = 20;
export const maxFlexible = 6;

export const efforts = ["quick", "normal", "elaborate"] as const;
export type Effort = (typeof efforts)[number];

const keys = ["kcal", "protein", "carbs", "fat"] as const;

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

/** Within these limits a meal is good enough and closer is not better. */
const enough = { kcal: 100, proteinShort: 20, fatOver: 15 };
/** The search stays a little inside, so that rounding does not cross a limit. */
const margin = 0.95;

/** Plain sentences for everything that is not good enough. */
export function missesOf(difference: Values) {
  const amount = (value: number) => Math.ceil(Math.abs(value));
  return [
    ...(Math.abs(difference.kcal) > enough.kcal
      ? [
          `${amount(difference.kcal)} kcal ${difference.kcal > 0 ? "too much" : "short"}`,
        ]
      : []),
    ...(difference.protein < -enough.proteinShort
      ? [`${amount(difference.protein)} g protein short`]
      : []),
    ...(difference.fat > enough.fatOver
      ? [`${amount(difference.fat)} g fat too much`]
      : []),
  ];
}

/**
 * How far totals are from good enough. What is within the limits counts very
 * little and only decides between otherwise equal results.
 */
export function deviation(
  kcal: number,
  protein: number,
  carbs: number,
  fat: number,
) {
  const off = Math.abs(kcal) / enough.kcal;
  const short = Math.max(0, -protein) / enough.proteinShort;
  const over = Math.max(0, fat) / enough.fatOver;
  let result =
    0.005 * (off * off + short * short + over * over) +
    0.000001 * carbs * carbs;
  for (const value of [off, short, over])
    if (value > margin) result += 100 * (value - margin) ** 2;
  return result;
}

export type AmountRange = { minimum: number; maximum: number; step: number };
export type FitItem = {
  /** Per 100 g or ml. */
  macros: Values;
  /** The saved amount. A flexible ingredient is pulled towards it a little. */
  quantity: number;
} & (
  | { mode: "fixed" }
  /** The search begins at start, or at the saved amount. */
  | ({ mode: "flexible"; start?: number } & AmountRange)
  /** Keeps its ratio to the flexible ingredient at this index. */
  | { mode: "follows"; follows: number }
);

/** Small pull towards the saved recipe, decides between equally good results. */
const keepRecipe = 0.02;
const jumps = [-16, -8, -4, -2, -1, 1, 2, 4, 8, 16];

const lastStep = (range: AmountRange) =>
  Math.floor((range.maximum - range.minimum) / range.step + 1e-9);

/** The nearest amount that lies on a step of the range. */
export const onStep = (range: AmountRange, amount: number) =>
  clean(
    range.minimum +
      Math.min(
        lastStep(range),
        Math.max(0, Math.round((amount - range.minimum) / range.step)),
      ) *
        range.step,
  );

/** The amount of an ingredient that follows another one, as it can be weighed. */
export const roundFollower = (amount: number) =>
  amount < 10 ? Math.round(amount * 10) / 10 : Math.round(amount);

/**
 * Searches the allowed steps and takes the best move of one or two ingredients
 * until none improves the result. The same input always gives the same amounts.
 * They are close to the best ones, not proven to be.
 */
export function fitMeal(items: readonly FitItem[], target: Values) {
  const free = items.flatMap((item, index) =>
    item.mode === "flexible" ? [{ ...item, index }] : [],
  );
  const base = keys.map((key) => -target[key]);
  // What one gram or milliliter changes, including the followers.
  const each = free.map(() => [0, 0, 0, 0]);
  items.forEach((item, index) => {
    const lead = item.mode === "follows" ? item.follows : index;
    const at = free.findIndex((entry) => entry.index === lead);
    const amount =
      item.mode === "follows" ? item.quantity / free[at].quantity : 1;
    keys.forEach((key, column) => {
      if (at < 0) base[column] += (item.macros[key] * item.quantity) / 100;
      else each[at][column] += (item.macros[key] * amount) / 100;
    });
  });
  const cost = (chosen: number[]) => {
    let [kcal, protein, carbs, fat] = base;
    let pull = 0;
    for (let at = 0; at < free.length; at++) {
      const amount = chosen[at],
        item = free[at];
      kcal += each[at][0] * amount;
      protein += each[at][1] * amount;
      carbs += each[at][2] * amount;
      fat += each[at][3] * amount;
      const moved = (amount - item.quantity) / (item.maximum - item.minimum);
      pull += moved * moved;
    }
    return deviation(kcal, protein, carbs, fat) + keepRecipe * pull;
  };

  let chosen = free.map((item) => onStep(item, item.start ?? item.quantity));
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
  return items.map((item, index) => {
    if (item.mode === "fixed") return item.quantity;
    const lead = item.mode === "follows" ? item.follows : index;
    const at = free.findIndex((entry) => entry.index === lead);
    return item.mode === "follows"
      ? roundFollower((item.quantity * chosen[at]) / free[at].quantity)
      : clean(chosen[at]);
  });
}

/**
 * How far an ingredient may move for one plan: up to 20% from its saved amount
 * and always at least one step, within its own limits. Null without any room.
 */
export function planRange(
  quantity: number,
  range: AmountRange,
): AmountRange | null {
  const { minimum, step } = range;
  const last = lastStep(range);
  const position = (quantity - minimum) / step;
  const below = Math.ceil(position - 1e-6) - 1,
    above = Math.floor(position + 1e-6) + 1;
  const reach = (quantity * 0.2) / step;
  const first = Math.max(
    0,
    Math.min(below, Math.ceil(position - reach - 1e-6)),
  );
  const end = Math.min(
    last,
    Math.max(above, Math.floor(position + reach + 1e-6)),
  );
  return first < end
    ? {
        minimum: clean(minimum + first * step),
        maximum: clean(minimum + end * step),
        step,
      }
    : null;
}

/** An amount in pieces, if it is a count someone would say. */
export function piecesIn(quantity: number, size: number | null) {
  if (!size) return null;
  const pieces = Math.round((quantity / size) * 4) / 4;
  return pieces > 0 && Math.abs(pieces * size - quantity) < 0.005
    ? pieces
    : null;
}

export type MacroType = "protein" | "carbs" | "fat";
/** The macro a meal is rich in by its share of the energy, or null. */
export function macroType(totals: Values | null): MacroType | null {
  if (!totals) return null;
  const energy = {
    protein: totals.protein * 4,
    carbs: totals.carbs * 4,
    fat: totals.fat * 9,
  };
  const all = energy.protein + energy.carbs + energy.fat;
  if (all <= 0) return null;
  const [[type, excess]] = (
    [
      ["protein", energy.protein / all / 0.3],
      ["carbs", energy.carbs / all / 0.55],
      ["fat", energy.fat / all / 0.45],
    ] as [MacroType, number][]
  ).sort((a, b) => b[1] - a[1]);
  return excess >= 1 ? type : null;
}

/** One food of a plan. A plan is a free list and never changes the saved meal. */
export type PlanItem = {
  foodId: string;
  name: string;
  unit: "g" | "ml";
  /** Per 100 g or ml. */
  macros: Values;
  amountPerPiece: number | null;
  quantity: number;
  /** The amount in the saved meal, or the usual one of a snack. */
  savedQuantity: number;
  /** Null when the amount only changes by hand. */
  range: AmountRange | null;
  /** Index of the food whose ratio is kept. */
  follows: number | null;
  snack: boolean;
  /** The saved meal it is logged under. Null for what two meals share. */
  mealId: string | null;
  /** Set by hand or always the same. The other amounts are fitted around it. */
  locked: boolean;
};

export type SnackPortion = { minimum: number; maximum: number };
/** A default portion stays within all of these, but is at least one piece. */
const snackLimits = { kcal: 250, g: 200, ml: 500 };

/** Between these limits a food is suggested as a snack until they are changed. */
export function defaultSnackPortion(food: {
  unit: "g" | "ml";
  kcal: number | null;
  amountPerPiece?: number | null;
}): SnackPortion {
  const { unit, kcal, amountPerPiece: piece } = food;
  const most = Math.min(
    snackLimits[unit],
    kcal ? (snackLimits.kcal / kcal) * 100 : Infinity,
  );
  if (piece)
    return {
      minimum: piece,
      maximum: clean(Math.max(1, Math.floor(most / piece + 1e-6)) * piece),
    };
  const step = snackStep(unit, most);
  const maximum = Math.max(1, Math.floor(most / step + 1e-6)) * step;
  const least = unit === "ml" ? 100 : 10;
  return {
    minimum: Math.min(
      maximum,
      Math.max(least, Math.round((maximum * 0.4) / step) * step),
    ),
    maximum,
  };
}

const snackStep = (unit: "g" | "ml", most: number) =>
  unit === "ml"
    ? most < 100
      ? 10
      : 50
    : most <= 40
      ? 5
      : most <= 150
        ? 10
        : 25;

/**
 * The amounts a snack is suggested in: whole pieces if one lies within its
 * portion. The usual amount is in the middle, and the range is null when only
 * one amount is possible.
 */
export function snackAmounts(
  { minimum, maximum }: SnackPortion,
  { unit, amountPerPiece: piece }: Pick<PlanItem, "unit" | "amountPerPiece">,
): { quantity: number; range: AmountRange | null } {
  const range = { minimum, maximum, step: 0 };
  const first = piece ? Math.max(1, Math.ceil(minimum / piece - 1e-6)) : 0,
    last = piece ? Math.floor(maximum / piece + 1e-6) : -1;
  if (piece && last >= first) {
    range.minimum = clean(first * piece);
    range.maximum = clean(last * piece);
    range.step = piece;
  } else range.step = Math.min(snackStep(unit, maximum), maximum - minimum);
  if (range.maximum - range.minimum < 0.01)
    return { quantity: range.minimum, range: null };
  range.maximum = clean(range.minimum + lastStep(range) * range.step);
  return {
    quantity: onStep(range, (range.minimum + range.maximum) / 2),
    range,
  };
}

export type MealRule = { mode: "fixed" } | ({ mode: "flexible" } & AmountRange);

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

/** The foods of a saved meal with their saved amounts, as the start of a plan. */
export const planItems = (
  items: readonly {
    foodId: string;
    name: string;
    unit: "g" | "ml";
    macros: Record<Macro, number | null>;
    amountPerPiece: number | null;
    quantity: number;
    mode: MealMode;
    minimum: number | null;
    maximum: number | null;
    step: number | null;
    follows: number | null;
  }[],
  mealId: string,
): PlanItem[] =>
  items.map((item) => ({
    foodId: item.foodId,
    name: item.name,
    unit: item.unit,
    macros: item.macros as Values,
    amountPerPiece: item.amountPerPiece,
    quantity: item.quantity,
    savedQuantity: item.quantity,
    range:
      item.mode === "flexible"
        ? planRange(item.quantity, {
            minimum: item.minimum!,
            maximum: item.maximum!,
            step: item.step!,
          })
        : null,
    follows: item.follows,
    snack: false,
    mealId,
    locked: item.mode === "fixed",
  }));
