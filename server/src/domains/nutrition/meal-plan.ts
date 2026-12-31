/** Combines saved meals with snacks. Pure, except for the given pause. */
import {
  deviation,
  fitMeal,
  mealTotals,
  missesOf,
  onStep,
  piecesIn,
  roundFollower,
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

export const planCount = 3;
const maxSnacks = 3;
/** More snacks than these are not compared; the most used come first. */
export const comparedSnacks = 20;
/** So many meals, and so many pairs of meals, are fitted exactly. */
const finalists = 8;
/** So many pairs of meals are compared with snacks. */
const comparedPairs = 40;
const scales = [1, 0.9, 1.1, 0.8, 1.2];
/** A snack has to improve a plan by this much. */
const snackCost = 0.03;
/** Between good plans, a snack counts like logging the meal less often. */
const snackRank = 0.5;
/** A coarse result this close to good enough can still become good. */
const nearlyGood = 30;
/** A meal that is further below the target is also tried with a second one. */
const shortKcal = 100;

const round = (value: number) => Math.round(value * 100) / 100;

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

type SnackSet = {
  items: PlanItem[];
  totals: Values;
  /** One bit for each snack in it. */
  foods: number;
};
const plus = (a: Values, b: Values): Values => ({
  kcal: a.kcal + b.kcal,
  protein: a.protein + b.protein,
  carbs: a.carbs + b.carbs,
  fat: a.fat + b.fat,
});
const isDrink = (item: PlanItem) => item.snack && item.unit === "ml";

/**
 * All sets of up to three snacks with at most one drink, grouped by their
 * size. Snacks the person asked for count as well.
 */
function snackSets(snacks: readonly PlanItem[], wanted: readonly PlanItem[]) {
  const room = maxSnacks - wanted.filter((item) => item.snack).length;
  const portions = snacks.map(portionsOf);
  const sets: SnackSet[][] = [[{ items: [], totals: totalsOf([]), foods: 0 }]];
  const add = (from: number, set: SnackSet, drink: boolean) => {
    const count = set.items.length + 1;
    if (count > room) return;
    for (let next = from; next < portions.length; next++) {
      const drinks = isDrink(snacks[next]);
      if (drink && drinks) continue;
      for (const { item, totals } of portions[next]) {
        const larger = {
          items: [...set.items, item],
          totals: plus(set.totals, totals),
          foods: set.foods | (1 << next),
        };
        (sets[count] ??= []).push(larger);
        add(next + 1, larger, drink || drinks);
      }
    }
  };
  add(0, sets[0][0], wanted.some(isDrink));
  return sets;
}

/** One saved meal, or two that are eaten together. */
type Combination = { meals: PlanMeal[]; items: PlanItem[] };
type Start = { cost: number; items: PlanItem[]; kcal: number };

/**
 * The best start for each number of snacks: one factor for all amounts of the
 * meal and one set of snacks that are not in it already.
 */
function coarse(
  { items: own }: Combination,
  snacks: readonly PlanItem[],
  sets: readonly SnackSet[][],
  target: Values,
): Start[] {
  const taken = snacks.reduce(
    (bits, snack, index) =>
      own.some((item) => item.foodId === snack.foodId)
        ? bits | (1 << index)
        : bits,
    0,
  );
  const best: (
    { cost: number; items: PlanItem[]; set: SnackSet } | undefined
  )[] = sets.map(() => undefined);
  const seen = new Set<string>();
  for (const factor of scales) {
    const items = scaled(own, factor);
    const key = items.map((item) => item.quantity).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const { kcal, protein, carbs, fat } = totalsOf(items);
    sets.forEach((group, count) => {
      let cost = best[count]?.cost ?? Infinity;
      for (const set of group) {
        if (set.foods & taken) continue;
        const value = deviation(
          kcal + set.totals.kcal - target.kcal,
          protein + set.totals.protein - target.protein,
          carbs + set.totals.carbs - target.carbs,
          fat + set.totals.fat - target.fat,
        );
        if (value < cost - 1e-12) {
          cost = value;
          best[count] = { cost, items, set };
        }
      }
    });
  }
  return best.flatMap((start, count) =>
    start
      ? [
          {
            cost: start.cost + snackCost * count,
            items: [...start.items, ...start.set.items],
            kcal: totalsOf(start.items).kcal + start.set.totals.kcal,
          },
        ]
      : [],
  );
}
const closest = (starts: readonly Start[]) =>
  starts.reduce((best, start) => (start.cost < best.cost ? start : best));

const costOf = ({ difference }: { difference: Values }) =>
  deviation(
    difference.kcal,
    difference.protein,
    difference.carbs,
    difference.fat,
  );

/** The exact amounts with as few snacks as a good result needs. */
function fitFewest(starts: readonly Start[], target: Values) {
  const near = starts.filter((start) => start.cost < nearlyGood);
  let best: { cost: number; plan: ReturnType<typeof rate> } | undefined;
  for (const { items } of near.length ? near : [closest(starts)]) {
    const plan = adjustPlan(items, target);
    if (plan.good) return plan;
    const cost =
      costOf(plan) + snackCost * items.filter((item) => item.snack).length;
    if (!best || cost < best.cost) best = { cost, plan };
  }
  return best!.plan;
}

/** The food with the most calories. Two meals built on it are not combined. */
const mainFood = (items: readonly PlanItem[]) =>
  items.reduce((main, item) =>
    item.macros.kcal * item.savedQuantity >
    main.macros.kcal * main.savedQuantity
      ? item
      : main,
  ).foodId;

/**
 * Meals as one list of foods. A food with a wanted amount gets it, wherever it
 * is, and is added if no meal has it.
 */
function combine(
  meals: PlanMeal[],
  locked: readonly PlanItem[] = [],
): Combination {
  const items: PlanItem[] = [];
  for (const meal of meals) {
    const offset = items.length;
    const given = new Set<string>();
    for (const item of meal.items) {
      const wanted = locked.find((food) => food.foodId === item.foodId);
      items.push({
        ...item,
        follows: item.follows === null ? null : item.follows + offset,
        // A food that is in the meal twice gets the whole amount once.
        ...(wanted && {
          quantity: given.has(item.foodId) ? 0 : wanted.quantity,
          locked: true,
        }),
      });
      given.add(item.foodId);
    }
  }
  return {
    meals,
    items: [
      ...items,
      ...locked.filter(
        (food) => !items.some((item) => item.foodId === food.foodId),
      ),
    ],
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
 * Pairs that could reach the target, the most promising first. Judged by the
 * least and the most both meals can have, with the most snacks can add.
 */
function promisingPairs(
  meals: readonly PlanMeal[],
  short: ReadonlySet<PlanMeal>,
  locked: readonly PlanItem[],
  sets: readonly SnackSet[][],
  target: Values,
) {
  const most = (key: "kcal" | "protein") =>
    sets.flat().reduce((max, set) => Math.max(max, set.totals[key]), 0);
  const added = { kcal: most("kcal"), protein: most("protein") };
  const facts = meals.map((meal) => {
    const { items } = combine([meal]);
    return {
      meal,
      main: mainFood(items),
      low: totalsOf(scaled(items, 0.8)),
      high: totalsOf(scaled(items, 1.2)),
      locked: locked.filter((food) =>
        items.some((item) => item.foodId === food.foodId),
      ),
    };
  });
  const pairs: { meals: PlanMeal[]; cost: number; habit: number }[] = [];
  facts.forEach((a, index) => {
    for (const b of facts.slice(index + 1)) {
      if (!short.has(a.meal) && !short.has(b.meal)) continue;
      // An amount that was asked for cannot belong to both meals.
      if (a.main === b.main || a.locked.some((food) => b.locked.includes(food)))
        continue;
      const low = plus(a.low, b.low),
        high = plus(a.high, b.high);
      pairs.push({
        meals: [a.meal, b.meal],
        cost: deviation(
          Math.max(0, low.kcal - target.kcal) +
            Math.max(0, target.kcal - high.kcal - added.kcal),
          Math.min(0, high.protein + added.protein - target.protein),
          0,
          Math.max(0, low.fat - target.fat),
        ),
        habit: habit(a.meal) + habit(b.meal),
      });
    }
  });
  return pairs
    .sort((a, b) => a.cost - b.cost || b.habit - a.habit)
    .slice(0, comparedPairs)
    .map((pair) => pair.meals);
}

/**
 * Up to three plans, the good ones first and preferably without the same meal
 * twice. Several meals still to come keep their normal size and get no snacks.
 * Without calories left there is no plan.
 */
export async function suggestPlans(
  meals: readonly PlanMeal[],
  allSnacks: readonly PlanItem[],
  target: Values,
  {
    lastMeal,
    locked = [],
    pause = async () => {},
  }: {
    lastMeal: boolean;
    /** Foods with the amounts the person wants, in a meal or not. */
    locked?: readonly PlanItem[];
    pause?: () => Promise<unknown>;
  },
) {
  if (target.kcal <= 0) return [];
  type Candidate = { meals: PlanMeal[] };
  const habitOf = ({ meals }: Candidate) =>
    meals.reduce((sum, meal) => sum + habit(meal), 0) / meals.length;
  const nameOf = ({ meals }: Candidate) =>
    meals.map((meal) => meal.name).join(" + ");
  const idOf = ({ meals }: Candidate) => meals.map((meal) => meal.id).join();
  const byName = (a: Candidate, b: Candidate) =>
    nameOf(a).localeCompare(nameOf(b)) || idOf(a).localeCompare(idOf(b));

  const singles = meals.map((meal) => combine([meal], locked));
  let rated: { meals: PlanMeal[]; plan: ReturnType<typeof rate> }[];
  if (lastMeal) {
    const snacks = allSnacks
      .filter((snack) => !locked.some((food) => food.foodId === snack.foodId))
      .slice(0, comparedSnacks);
    const sets = snackSets(snacks, locked);
    /** Compares all combinations roughly and calculates the best ones. */
    const search = async (combinations: readonly Combination[]) => {
      const found = [];
      for (const combination of combinations) {
        const starts = coarse(combination, snacks, sets, target);
        found.push({ meals: combination.meals, starts, best: closest(starts) });
        // The search is synchronous. Let other requests in between two meals.
        await pause();
      }
      found.sort((a, b) => {
        const near =
          Number(b.best.cost < nearlyGood) - Number(a.best.cost < nearlyGood);
        return (
          near ||
          (a.best.cost < nearlyGood ? habitOf(b) - habitOf(a) : 0) ||
          a.best.cost - b.best.cost ||
          byName(a, b)
        );
      });
      const plans = [];
      for (const { meals, starts } of found.slice(0, finalists)) {
        plans.push({ meals, plan: fitFewest(starts, target) });
        await pause();
      }
      return { plans, others: found.slice(finalists) };
    };
    const single = await search(singles);
    const short = new Set(
      [
        ...single.plans.map(({ meals, plan }) => ({
          meals,
          kcal: plan.totals.kcal,
        })),
        ...single.others.map(({ meals, best }) => ({ meals, kcal: best.kcal })),
      ]
        .filter(({ kcal }) => target.kcal - kcal > shortKcal)
        .map(({ meals: [meal] }) => meal),
    );
    const pairs = short.size
      ? promisingPairs(meals, short, locked, sets, target)
      : [];
    rated = [
      ...single.plans,
      ...(await search(pairs.map((pair) => combine(pair, locked)))).plans,
    ];
  } else
    rated = singles.map(({ meals, items }) => ({
      meals,
      plan: locked.length ? adjustPlan(items, target) : rate(items, target),
    }));

  const rank = (candidate: (typeof rated)[number]) =>
    habitOf(candidate) -
    snackRank * candidate.plan.items.filter((item) => item.snack).length;
  rated.sort(
    (a, b) =>
      Number(b.plan.good) - Number(a.plan.good) ||
      (a.plan.good ? rank(b) - rank(a) : 0) ||
      costOf(a.plan) - costOf(b.plan) ||
      byName(a, b),
  );
  const chosen: typeof rated = [];
  const fresh = ({ meals }: Candidate) =>
    !chosen.some((other) => other.meals.some((meal) => meals.includes(meal)));
  for (const allowed of [
    (candidate: (typeof rated)[number]) =>
      candidate.plan.good && fresh(candidate),
    (candidate: (typeof rated)[number]) => candidate.plan.good,
    fresh,
    () => true,
  ])
    for (const candidate of rated)
      if (
        chosen.length < planCount &&
        !chosen.includes(candidate) &&
        allowed(candidate)
      )
        chosen.push(candidate);
  return chosen.map(({ meals, plan }) => ({
    meals: meals.map(({ id, name, effort }) => ({ mealId: id, name, effort })),
    name: nameOf({ meals }),
    ...plan,
    items: plan.items.map((item) => ({
      ...item,
      // Two meals share their snacks, one meal has its own.
      mealId: item.mealId ?? (meals.length === 1 ? meals[0].id : null),
    })),
  }));
}
