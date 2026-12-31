/** Combines saved meals with snacks. Pure, except for the given pause. */
import {
  deviation,
  fitMeal,
  mealTotals,
  missesOf,
  onStep,
  piecesIn,
  planRange,
  roundFollower,
  type AmountRange,
  type Effort,
  type FitItem,
  type PlanItem,
  type Values,
} from "./meal-fit.js";

export type PlanMeal = {
  id: string;
  name: string;
  effort: Effort;
  /** With their saved amounts. */
  items: PlanItem[];
  /** How often it was logged lately, and how many days ago last. */
  uses: number;
  daysAgo: number | null;
};
export type Portions = { low: number; middle: number; high: number };

export const planCount = 3;
const maxSnacks = 2;
/** More snacks than these are not compared; the most used come first. */
export const comparedSnacks = 30;
/** So many meals are fitted exactly. */
const finalists = 8;
const scales = [1, 0.9, 1.1, 0.8, 1.2];
/** A snack has to improve a plan by this much. */
const snackCost = 0.03;
/** A coarse result this close to good enough can still become good. */
const nearlyGood = 30;

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The amounts a snack is suggested in, from its usual portions. Never less than
 * a sensible portion: one piece, 100 ml or 10 g, and half of what is usual.
 */
export function snackPortion(food: {
  unit: "g" | "ml";
  amountPerPiece: number | null;
  typical: number | null;
  portions: Portions | null;
}): { quantity: number; range: AmountRange } {
  const { unit, amountPerPiece: piece, typical, portions } = food;
  const usual =
    portions?.middle ?? typical ?? piece ?? (unit === "ml" ? 200 : 30);
  const step =
    piece ?? (unit === "ml" ? 50 : usual <= 40 ? 5 : usual <= 150 ? 10 : 25);
  const least = piece ?? Math.max(step, unit === "ml" ? 100 : 10);
  const whole = (amount: number, to: (value: number) => number) =>
    round(Math.max(1, to(round(amount / step))) * step);
  const lowest = Math.max(
    least,
    whole(Math.max(portions?.low ?? usual, usual / 2), Math.ceil),
  );
  const quantity = Math.max(least, whole(usual, Math.round));
  const highest = whole(portions?.high ?? usual, Math.floor);
  if (highest > lowest)
    return {
      quantity: Math.min(highest, Math.max(lowest, quantity)),
      range: { minimum: lowest, maximum: highest, step },
    };
  // One known portion: as much room as an ingredient of a meal.
  const range = planRange(quantity, {
    minimum: least,
    maximum: round(quantity * 2),
    step,
  })!;
  return { quantity, range };
}

const totalsOf = (items: readonly PlanItem[]) =>
  mealTotals(
    items,
    items.map((item) => item.quantity),
  );

/** Whether an item follows one whose amount is still calculated. */
const leadOf = (items: readonly PlanItem[], item: PlanItem) =>
  !item.locked && item.follows !== null ? items[item.follows] : undefined;

function fitted(items: PlanItem[], target: Values): PlanItem[] {
  const inputs = items.map((item): FitItem => {
    const { macros, savedQuantity: quantity, range } = item;
    if (item.locked) return { macros, quantity: item.quantity, mode: "fixed" };
    const lead = leadOf(items, item);
    if (lead)
      return !lead.locked && lead.range
        ? { macros, quantity, mode: "follows", follows: item.follows! }
        : {
            macros,
            quantity: roundFollower(
              (quantity * lead.quantity) / lead.savedQuantity,
            ),
            mode: "fixed",
          };
    return range
      ? { macros, quantity, mode: "flexible", start: item.quantity, ...range }
      : { macros, quantity: item.quantity, mode: "fixed" };
  });
  const amounts = fitMeal(inputs, target);
  return items.map((item, index) => ({ ...item, quantity: amounts[index] }));
}

function rate(items: PlanItem[], target: Values) {
  const totals = totalsOf(items);
  const difference = Object.fromEntries(
    Object.entries(totals).map(([key, value]) => [
      key,
      round(value - target[key as keyof Values]),
    ]),
  ) as Values;
  const misses = missesOf(difference);
  return {
    good: !misses.length,
    /** What is not good enough, in plain words. */
    misses,
    items: items.map((item) => ({
      ...item,
      pieces: piecesIn(item.quantity, item.amountPerPiece),
    })),
    totals: Object.fromEntries(
      Object.entries(totals).map(([key, value]) => [key, round(value)]),
    ) as Values,
    difference,
  };
}

/** Fits everything that is not locked around what is. */
export const adjustPlan = (items: PlanItem[], target: Values) =>
  rate(fitted(items, target), target);

/** All amounts of a meal times one factor, on the steps of its ingredients. */
function scaled(items: PlanItem[], factor: number) {
  const amounts = items.map((item) =>
    item.locked || !item.range
      ? item.quantity
      : onStep(item.range, item.savedQuantity * factor),
  );
  return items.map((item, index) => ({
    ...item,
    quantity: leadOf(items, item)
      ? roundFollower(
          (item.savedQuantity * amounts[item.follows!]) /
            items[item.follows!].savedQuantity,
        )
      : amounts[index],
  }));
}

type Portion = { item: PlanItem; totals: Values };
const portionsOf = (snack: PlanItem): Portion[] =>
  [
    ...new Set([
      snack.savedQuantity,
      ...(snack.range ? [snack.range.minimum, snack.range.maximum] : []),
    ]),
  ].map((quantity) => {
    const item = { ...snack, quantity };
    return { item, totals: totalsOf([item]) };
  });

/** The best start for a meal: one factor for all amounts and up to two snacks. */
function coarse(meal: PlanMeal, snacks: Portion[][], target: Values) {
  const allowed = snacks.filter(
    ([{ item }]) => !meal.items.some((own) => own.foodId === item.foodId),
  );
  let best: { cost: number; items: PlanItem[]; added: Portion[] } | undefined;
  const seen = new Set<string>();
  for (const factor of scales) {
    const items = scaled(meal.items, factor);
    const key = items.map((item) => item.quantity).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const own = totalsOf(items);
    const visit = (from: number, sums: Values, added: Portion[]) => {
      const cost =
        deviation(
          sums.kcal - target.kcal,
          sums.protein - target.protein,
          sums.carbs - target.carbs,
          sums.fat - target.fat,
        ) +
        snackCost * added.length;
      if (!best || cost < best.cost - 1e-12) best = { cost, items, added };
      if (added.length === maxSnacks) return;
      for (let next = from; next < allowed.length; next++)
        for (const portion of allowed[next])
          visit(
            next + 1,
            {
              kcal: sums.kcal + portion.totals.kcal,
              protein: sums.protein + portion.totals.protein,
              carbs: sums.carbs + portion.totals.carbs,
              fat: sums.fat + portion.totals.fat,
            },
            [...added, portion],
          );
    };
    visit(0, own, []);
  }
  return {
    meal,
    cost: best!.cost,
    items: [...best!.items, ...best!.added.map((portion) => portion.item)],
  };
}

const effortBonus: Record<Effort, number> = {
  quick: 0.5,
  normal: 0,
  elaborate: -0.5,
};
/** Often logged meals rank higher, those eaten in the last days lower. */
export const habit = ({ uses, daysAgo, effort }: Omit<PlanMeal, "items">) =>
  Math.log2(1 + uses) -
  (daysAgo === null ? 0 : 3 * 2 ** (-Math.max(0, daysAgo) / 2)) +
  effortBonus[effort];

/**
 * Up to three plans with different meals, the good ones first. Several meals
 * still to come keep their normal size and get no snacks.
 */
export async function suggestPlans(
  meals: readonly PlanMeal[],
  snacks: readonly PlanItem[],
  target: Values,
  {
    lastMeal,
    pause = async () => {},
  }: { lastMeal: boolean; pause?: () => Promise<unknown> },
) {
  const byHabit = (a: { meal: PlanMeal }, b: { meal: PlanMeal }) =>
    habit(b.meal) - habit(a.meal);
  const byName = (a: { meal: PlanMeal }, b: { meal: PlanMeal }) =>
    a.meal.name.localeCompare(b.meal.name) ||
    a.meal.id.localeCompare(b.meal.id);
  const present = ({ meal, items }: { meal: PlanMeal; items: PlanItem[] }) => ({
    mealId: meal.id,
    name: meal.name,
    effort: meal.effort,
    ...rate(items, target),
  });
  const costOf = ({ difference }: { difference: Values }) =>
    deviation(
      difference.kcal,
      difference.protein,
      difference.carbs,
      difference.fat,
    );

  let candidates: { meal: PlanMeal; items: PlanItem[] }[];
  if (lastMeal) {
    const portions = snacks.slice(0, comparedSnacks).map(portionsOf);
    const starts = [];
    for (const meal of meals) {
      starts.push(coarse(meal, portions, target));
      // The search is synchronous. Let other requests in between two meals.
      await pause();
    }
    starts.sort((a, b) => {
      const near = Number(b.cost < nearlyGood) - Number(a.cost < nearlyGood);
      return (
        near ||
        (a.cost < nearlyGood ? byHabit(a, b) : 0) ||
        a.cost - b.cost ||
        byName(a, b)
      );
    });
    candidates = [];
    for (const { meal, items } of starts.slice(0, finalists)) {
      candidates.push({ meal, items: fitted(items, target) });
      await pause();
    }
  } else candidates = meals.map((meal) => ({ meal, items: meal.items }));

  return candidates
    .map((candidate) => ({ ...candidate, plan: present(candidate) }))
    .sort(
      (a, b) =>
        Number(b.plan.good) - Number(a.plan.good) ||
        (a.plan.good ? byHabit(a, b) : 0) ||
        costOf(a.plan) - costOf(b.plan) ||
        byName(a, b),
    )
    .slice(0, planCount)
    .map(({ plan }) => plan);
}
