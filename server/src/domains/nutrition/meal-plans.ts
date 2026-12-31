import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { z } from "zod";
import { accountToday } from "../../shared/account-calendar.js";
import { validDay } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { inputParser } from "../../shared/validation.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import {
  baseQuantity,
  changeNutrition,
  createEntry,
  macroKeys,
  shiftDay,
  type Food,
} from "./data.js";
import {
  defaultSnackPortion,
  efforts,
  planItems,
  snackAmounts,
  type PlanItem,
  type Values,
} from "./meal-fit.js";
import {
  adjustPlan,
  comparedSnacks,
  suggestPlans,
  type PlanMeal,
} from "./meal-plan.js";
import { findMeal, mealEffort, mealProblem, readMeals } from "./meals.js";
import { readNutritionDayBalance } from "./queries.js";

/** A plan can hold two saved meals, snacks and added foods. */
export const maxPlanItems = 60;
/** How far back habits are read. */
const habitDays = 90;

const amount = z.number().min(0).max(100_000);
const step = z.number().min(0.01).max(100_000);
const unit = z.enum(["g", "ml"]);

export const goalInput = {
  day: z.iso
    .date()
    .optional()
    .describe("Calendar date in the account time zone. Default today."),
  mealsLeft: z
    .number()
    .int()
    .min(1)
    .max(8)
    .optional()
    .describe(
      "Meals still to come on this day, including this one. Default 1. Above 1, meals keep their saved amounts, get no snacks and are compared with an even share of what is left.",
    ),
  plannedKcal: z
    .number()
    .min(0)
    .max(20_000)
    .optional()
    .describe(
      "Calories already planned for later. Taken off the calories and carbs that are left, not off protein and fat.",
    ),
  target: z
    .number()
    .min(1)
    .max(20_000)
    .optional()
    .describe(
      "Calories for this meal instead of what is left. The macros follow in the proportion of the daily targets. Not together with mealsLeft above 1 or plannedKcal.",
    ),
};
export const suggestInput = {
  ...goalInput,
  effort: mealEffort
    .optional()
    .describe("Only meals with at most this effort."),
  excludeFoodIds: z
    .array(z.uuid())
    .max(100)
    .optional()
    .describe(
      "Foods that are not available. Meals that contain one are left out, and they are not used as snacks.",
    ),
  mealIds: z
    .array(z.uuid())
    .min(1)
    .max(50)
    .optional()
    .describe("Only these saved meals."),
  lockedFoods: z
    .array(
      z.object({
        foodId: z.uuid(),
        quantity: step.describe("The exact amount in the unit."),
        unit: z
          .enum(["g", "ml", "piece"])
          .describe(
            "g or ml as in the food profile, or piece if the profile has a piece size.",
          ),
      }),
    )
    .min(1)
    .max(10)
    .optional()
    .describe(
      "Foods the user wants with exactly these amounts. One that is an ingredient of a meal gets this amount there; any other is added to every plan. Everything else is fitted around them, also with mealsLeft above 1.",
    ),
};
export const logItems = z
  .array(
    z.object({
      foodId: z.uuid(),
      name: z.string().max(200).optional().describe("Ignored when logging."),
      unit: unit.describe("Must match the food profile."),
      quantity: amount.describe("Amount in the unit. 0 skips the food."),
      pieces: z
        .number()
        .min(0.01)
        .max(1000)
        .nullable()
        .optional()
        .describe(
          "The same amount in pieces. Omit it when you change the quantity.",
        ),
      snack: z.boolean().optional().describe("Ignored when logging."),
      mealId: z
        .uuid()
        .nullable()
        .optional()
        .describe(
          "The saved meal this food is logged under. null for none; omit it to use the mealId of the call.",
        ),
    }),
  )
  .min(1)
  .max(maxPlanItems);

const parse = inputParser("Check the foods and amounts of the plan.");
const goalSchema = z.object(goalInput);
const suggestSchema = z.object(suggestInput);
const adjustSchema = z.object({
  ...goalInput,
  items: z
    .array(
      z.object({
        foodId: z.uuid(),
        unit,
        quantity: amount,
        savedQuantity: step,
        range: z
          .object({ minimum: amount, maximum: step, step })
          .refine((range) => range.maximum > range.minimum)
          .nullable(),
        follows: z
          .number()
          .int()
          .min(0)
          .max(maxPlanItems - 1)
          .nullable(),
        snack: z.boolean(),
        mealId: z.uuid().nullable().default(null),
        locked: z.boolean(),
      }),
    )
    .min(1)
    .max(maxPlanItems),
});
const logSchema = z.object({
  requestId: z.uuid(),
  day: z.iso.date(),
  time: z.string().nullable().optional(),
  mealId: z.uuid().optional(),
  items: logItems,
});

const round = (value: number) => Math.round(value * 100) / 100;

/** The calories and macros one meal should have. */
async function readTarget(user: string, input: z.infer<typeof goalSchema>) {
  const { mealsLeft = 1, plannedKcal = 0, target } = input;
  if (target !== undefined && (mealsLeft > 1 || plannedKcal > 0))
    throw new HttpError(
      400,
      "A calorie target is for this meal only. Leave out the meals still to come and the planned calories.",
    );
  const day = validDay(input.day ?? (await accountToday(user)));
  const { remaining, targets } = await readNutritionDayBalance(user, day);
  if (target !== undefined)
    return {
      day,
      mealsLeft,
      target: Object.fromEntries(
        macroKeys.map((key) => [
          key,
          round((Math.max(0, targets[key]) * target) / targets.kcal),
        ]),
      ) as Values,
    };
  if (macroKeys.some((key) => remaining[key] === null))
    throw new HttpError(
      422,
      "What is left of this day is unknown because logged food has no nutrition values. Choose a calorie target instead.",
    );
  const planned: Values = {
    kcal: plannedKcal,
    protein: 0,
    carbs: plannedKcal / 4,
    fat: 0,
  };
  return {
    day,
    mealsLeft,
    target: Object.fromEntries(
      macroKeys.map((key) => [
        key,
        round(Math.max(0, remaining[key]! - planned[key]) / mealsLeft),
      ]),
    ) as Values,
  };
}

const habitRange = (day: string) => [shiftDay(day, 1 - habitDays), day];

/** Snack foods with their portions, the most used first. */
async function readSnacks(user: string, day: string, excluded: string[]) {
  const { rows } = await postgresConnection().query<
    Pick<
      Food,
      "id" | "name" | "amountPerPiece" | "snackMinimum" | "snackMaximum"
    > & { unit: "g" | "ml"; macros: Values }
  >(
    `
    SELECT f.id,f.name,f.unit,f.amount_per_piece AS "amountPerPiece",
      f.snack_minimum AS "snackMinimum",f.snack_maximum AS "snackMaximum",
      jsonb_build_object('kcal',f.kcal,'protein',f.protein,'carbs',f.carbs,'fat',f.fat) AS macros
    FROM nutrition.foods f
    WHERE f.user_id=$1 AND f.snack AND f.unit IS NOT NULL AND f.id<>ALL($4)
      AND f.kcal>0 AND f.protein IS NOT NULL AND f.carbs IS NOT NULL AND f.fat IS NOT NULL
    ORDER BY (
      SELECT count(*) FROM nutrition.entries e WHERE e.user_id=f.user_id AND e.food_id=f.id AND e.day BETWEEN $2 AND $3
    ) DESC,f.name,f.id LIMIT $5
  `,
    [user, ...habitRange(day), excluded, comparedSnacks],
  );
  return rows.map(({ id, snackMinimum, snackMaximum, ...food }): PlanItem => {
    const { quantity, range } = snackAmounts(
      snackMinimum !== null && snackMaximum !== null
        ? { minimum: snackMinimum, maximum: snackMaximum }
        : defaultSnackPortion({ ...food, kcal: food.macros.kcal }),
      food,
    );
    return {
      foodId: id,
      ...food,
      quantity,
      savedQuantity: quantity,
      range,
      follows: null,
      snack: true,
      mealId: null,
      locked: false,
    };
  });
}

/** Foods with the amounts the person asked for. */
async function readLocked(
  user: string,
  wanted: NonNullable<z.infer<typeof suggestSchema>["lockedFoods"]>,
  excluded: string[],
) {
  const ids = wanted.map((food) => food.foodId.toLowerCase());
  if (new Set(ids).size < ids.length)
    throw new HttpError(400, "Name each locked food once.");
  if (ids.some((id) => excluded.includes(id)))
    throw new HttpError(400, "A food cannot be both locked and excluded.");
  const foods = await planFoods(user, wanted);
  return foods.map(({ id, unit, snack, ...food }, index): PlanItem => {
    const { quantity, unit: given } = wanted[index];
    const { value } = baseQuantity(
      { ...food, unit },
      { value: quantity, unit: given },
    );
    return {
      ...food,
      foodId: id,
      unit,
      quantity: value,
      savedQuantity: value,
      range: null,
      follows: null,
      snack,
      mealId: null,
      locked: true,
    };
  });
}

/** How often each meal was logged lately. One logging shares its creation time. */
async function readMealUse(user: string, day: string) {
  const { rows } = await postgresConnection().query<{
    mealId: string;
    uses: number;
    daysAgo: number;
  }>(
    `
    SELECT meal_id AS "mealId",count(DISTINCT created_at)::integer AS uses,$3::date-max(day) AS "daysAgo"
    FROM nutrition.entries WHERE user_id=$1 AND meal_id IS NOT NULL AND day BETWEEN $2 AND $3 GROUP BY meal_id
  `,
    [user, ...habitRange(day)],
  );
  return new Map(rows.map((row) => [row.mealId, row]));
}

const noCalories = "No calories are left for this day.";

/** Three plans for “What should I eat?”. Writes nothing. */
export async function suggestMeals(user: string, value: unknown) {
  const input = parse(suggestSchema, value);
  const { day, mealsLeft, target } = await readTarget(user, input);
  const excluded = (input.excludeFoodIds ?? []).map((id) => id.toLowerCase());
  const locked = await readLocked(user, input.lockedFoods ?? [], excluded);
  const saved = await readMeals(user, input.mealIds);
  const snacks = mealsLeft > 1 ? [] : await readSnacks(user, day, excluded);
  const use = await readMealUse(user, day);
  const skipped: { mealId: string; name: string | null; reason: string }[] = [];
  const meals: PlanMeal[] = [];
  const highest = efforts.indexOf(input.effort ?? "elaborate");
  for (const meal of saved) {
    if (efforts.indexOf(meal.effort) > highest) continue;
    const missing = meal.items.find((item) => excluded.includes(item.foodId));
    const reason = missing
      ? `Contains ${missing.name}.`
      : meal.items.map(mealProblem).find(Boolean);
    if (reason) {
      skipped.push({ mealId: meal.id, name: meal.name, reason });
      continue;
    }
    meals.push({
      id: meal.id,
      name: meal.name,
      effort: meal.effort,
      uses: use.get(meal.id)?.uses ?? 0,
      daysAgo: use.get(meal.id)?.daysAgo ?? null,
      items: planItems(meal.items, meal.id),
    });
  }
  for (const id of new Set(input.mealIds?.map((id) => id.toLowerCase())))
    if (!saved.some((meal) => meal.id === id))
      skipped.push({ mealId: id, name: null, reason: "Meal not found." });
  return {
    day,
    mealsLeft,
    target,
    /** Why there are no plans, if it is not about the meals. */
    ...(target.kcal <= 0 && { note: noCalories }),
    plans: await suggestPlans(meals, snacks, target, {
      lastMeal: mealsLeft === 1,
      locked,
      pause: () => setImmediate(),
    }),
    /** Meals that could not be suggested. */
    skipped,
  };
}

/** Current profiles of the foods of a plan, refusing what cannot be calculated. */
async function planFoods(
  user: string,
  items: { foodId: string; unit: "g" | "ml" | "piece" }[],
) {
  const { rows } = await postgresConnection().query<
    Pick<Food, "id" | "name" | "unit" | "macros" | "amountPerPiece" | "snack">
  >(
    `
    SELECT id,name,unit,snack,amount_per_piece AS "amountPerPiece",
      jsonb_build_object('kcal',kcal,'protein',protein,'carbs',carbs,'fat',fat) AS macros
    FROM nutrition.foods WHERE user_id=$1 AND id=ANY($2)
  `,
    [user, items.map((item) => item.foodId.toLowerCase())],
  );
  const foods = new Map(rows.map((food) => [food.id, food]));
  return items.map((item) => {
    const food = foods.get(item.foodId.toLowerCase());
    if (!food) throw new HttpError(404, "Food not found.");
    if (item.unit === "piece") {
      if (!food.unit || !food.amountPerPiece)
        throw new HttpError(
          422,
          `${food.name} has no piece size. Give its amount in ${food.unit ?? "g or ml"}.`,
        );
    } else if (food.unit !== item.unit)
      throw new HttpError(
        422,
        `${food.name} is now measured in ${food.unit ?? "no unit"} instead of ${item.unit}. Enter its amount again.`,
      );
    if (macroKeys.some((key) => food.macros[key] === null))
      throw new HttpError(422, `${food.name} needs all four nutrition values.`);
    return { ...food, unit: food.unit!, macros: food.macros as Values };
  });
}

/** Refits everything that is not locked. Writes nothing. */
export async function adjustMeal(user: string, value: unknown) {
  const { items, ...goal } = parse(adjustSchema, value);
  if (
    items.some(
      (item, index) =>
        item.follows !== null &&
        (item.follows === index ||
          !items[item.follows] ||
          items[item.follows].follows !== null),
    )
  )
    throw new HttpError(400, "A food can only scale with another one.");
  const foods = await planFoods(user, items);
  const { day, mealsLeft, target } = await readTarget(user, goal);
  return {
    day,
    mealsLeft,
    target,
    ...adjustPlan(
      items.map((item, index) => ({
        ...item,
        foodId: foods[index].id,
        name: foods[index].name,
        macros: foods[index].macros,
        amountPerPiece: foods[index].amountPerPiece,
      })),
      target,
    ),
  };
}

/** Logs exactly the given foods and amounts, all of them or none. */
export async function logMeal(
  user: string,
  value: unknown,
  time: { consumedAt?: string } | { eatenNow: true },
) {
  const input = parse(logSchema, value);
  const day = validDay(input.day);
  const mealId = input.mealId?.toLowerCase();
  const items = input.items.map(
    ({ foodId, unit, quantity, pieces, mealId }) => ({
      foodId: foodId.toLowerCase(),
      unit,
      quantity,
      pieces: pieces ?? null,
      // Left out when it is not given, as in requests from before it existed.
      ...(mealId !== undefined && { mealId: mealId && mealId.toLowerCase() }),
    }),
  );
  const mealOf = (item: (typeof items)[number]) =>
    item.mealId === undefined ? mealId : (item.mealId ?? undefined);
  if (!items.some((item) => item.quantity > 0))
    throw new HttpError(422, "Enter an amount for at least one food.");
  const eatenNow = "eatenNow" in time;
  const entries = await changeNutrition(user, () =>
    postgresWriteReceipt(
      user,
      "nutrition-plan-log",
      input.requestId,
      { mealId, day, time: input.time, items, ...time },
      async () => {
        for (const id of new Set([mealId, ...items.map(mealOf)]))
          if (id) await findMeal(user, id);
        const foods = await planFoods(user, items);
        const saved = [];
        for (const [index, item] of items.entries()) {
          const { foodId, quantity, pieces } = item;
          if (!quantity) continue;
          const food = foods[index];
          // Counted pieces are an estimate, because their size is an average.
          const counted = pieces
            ? baseQuantity(food, {
                value: pieces,
                unit: "piece",
                estimated: true,
              })
            : undefined;
          if (counted && Math.abs(counted.value - quantity) > 0.01)
            throw new HttpError(
              422,
              `${pieces} pieces of ${food.name} are ${round(counted.value)} ${food.unit}, not ${quantity} ${food.unit}. Correct one of them or leave out the pieces.`,
            );
          saved.push(
            await createEntry(
              user,
              {
                bookingId: randomUUID(),
                foodId,
                day,
                quantity,
                ...(counted ? { estimated: true } : {}),
                ...(eatenNow
                  ? { time: input.time }
                  : { consumedAt: time.consumedAt }),
              },
              counted?.recorded,
              { eatenNow, mealId: mealOf(item) },
            ),
          );
        }
        return saved;
      },
    ),
  );
  return { entries, day };
}
