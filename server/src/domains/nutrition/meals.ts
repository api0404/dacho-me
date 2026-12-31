import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { inputParser } from "../../shared/validation.js";
import {
  changeNutrition,
  findEntry,
  findFood,
  macroKeys,
  type Macros,
} from "./data.js";
import {
  defaultRules,
  efforts,
  macroType,
  maxFlexible,
  maxItems,
  mealTotals,
  type Effort,
  type MacroType,
  type MealMode,
  type Values,
} from "./meal-fit.js";

const quantity = z.number().min(0.01).max(100_000);
const ingredient = {
  foodId: z.uuid().describe("Food ID from the personal catalog."),
  unit: z
    .enum(["g", "ml"])
    .describe("Unit of all amounts. Must match the food profile."),
  quantity: quantity.describe("Saved amount in the unit of the food."),
};
export const mealItems = z
  .array(
    z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("fixed"), ...ingredient }),
      z.object({
        mode: z.literal("flexible"),
        ...ingredient,
        minimum: z.number().min(0).max(100_000),
        maximum: quantity,
        step: quantity.describe(
          "Amounts change from the minimum in these steps.",
        ),
      }),
      z.object({
        mode: z.literal("follows"),
        ...ingredient,
        follows: z
          .number()
          .int()
          .min(0)
          .max(maxItems - 1)
          .describe(
            "Position of the flexible ingredient whose ratio is kept, counted from 0.",
          ),
      }),
    ]),
  )
  .min(1)
  .max(maxItems);
export const mealName = z.string().trim().min(1).max(150);
export const mealNotes = z.string().trim().max(800);
export const entryIds = z.array(z.uuid()).min(1).max(maxItems);
export const mealEffort = z.enum(efforts);

const parse = inputParser("Check the ingredients and amounts of the meal.");
const mealInput = z.object({
  name: mealName,
  notes: mealNotes.optional(),
  effort: mealEffort.optional(),
  items: mealItems,
});
export type MealInput = z.infer<typeof mealInput>;
type MealItem = {
  position: number;
  foodId: string;
  name: string;
  brand: string;
  /** The unit of the amounts. The food may have another one by now. */
  unit: "g" | "ml";
  foodUnit: "g" | "ml" | null;
  amountPerPiece: number | null;
  /** Current values of the food per 100 g or ml. */
  macros: Macros;
  quantity: number;
  mode: MealMode;
  minimum: number | null;
  maximum: number | null;
  step: number | null;
  follows: number | null;
};
type MealRow = {
  id: string;
  name: string;
  notes: string;
  effort: Effort;
  revision: string;
  createdAt: Date;
  updatedAt: Date;
  items: MealItem[];
};
export type Meal = Omit<MealRow, "createdAt" | "updatedAt"> & {
  createdAt: string;
  updatedAt: string;
  /** Of the saved amounts. Null when an ingredient cannot be calculated. */
  totals: Values | null;
  /** The macro it is rich in, derived from the totals. */
  macroType: MacroType | null;
};

const round = (value: number) => Math.round(value * 100) / 100;
const rounded = (values: Values) =>
  Object.fromEntries(
    macroKeys.map((key) => [key, round(values[key])]),
  ) as Values;

/** Why an ingredient cannot be calculated, naming it. */
export function mealProblem(item: MealItem) {
  if (item.foodUnit !== item.unit)
    return `${item.name} is now measured in ${item.foodUnit ?? "no unit"} instead of ${item.unit}. Save its amount in the meal again.`;
  if (macroKeys.some((key) => item.macros[key] === null))
    return `${item.name} needs all four nutrition values.`;
}
function present(row: MealRow): Meal {
  const totals = row.items.some(mealProblem)
    ? null
    : rounded(
        mealTotals(
          row.items as { macros: Values }[],
          row.items.map((item) => item.quantity),
        ),
      );
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    totals,
    macroType: macroType(totals),
  };
}

/** All meals or those with the given IDs, the most recently updated first. */
export async function readMeals(user: string, ids?: string[]) {
  const { rows } = await postgresConnection().query<MealRow>(
    `
    SELECT m.id,m.name,m.notes,m.effort,m.revision,m.created_at AS "createdAt",m.updated_at AS "updatedAt",
      jsonb_agg(jsonb_build_object('position',i.position,'foodId',i.food_id,'name',f.name,'brand',f.brand,
        'unit',i.unit,'foodUnit',f.unit,'amountPerPiece',f.amount_per_piece,
        'macros',jsonb_build_object('kcal',f.kcal,'protein',f.protein,'carbs',f.carbs,'fat',f.fat),
        'quantity',i.quantity,'mode',i.mode,'minimum',i.minimum,'maximum',i.maximum,'step',i.step,
        'follows',i.follows) ORDER BY i.position) AS items
    FROM nutrition.meals m
    JOIN nutrition.meal_items i ON i.user_id=m.user_id AND i.meal_id=m.id
    JOIN nutrition.foods f ON f.user_id=i.user_id AND f.id=i.food_id
    WHERE m.user_id=$1 AND ($2::text[] IS NULL OR m.id=ANY($2))
    GROUP BY m.user_id,m.id ORDER BY m.updated_at DESC,m.id
  `,
    [user, ids?.map((id) => id.toLowerCase()) ?? null],
  );
  return rows.map(present);
}

export async function findMeal(user: string, id: string) {
  const [meal] = await readMeals(user, [id]);
  if (!meal) throw new HttpError(404, "Meal not found.");
  return meal;
}

/** Rules that need more than one field, or the foods. */
async function checkItems(user: string, items: MealInput["items"]) {
  if (items.filter((item) => item.mode === "flexible").length > maxFlexible)
    throw new HttpError(
      422,
      `At most ${maxFlexible} ingredients can be flexible.`,
    );
  for (const item of items) {
    const food = await findFood(user, item.foodId);
    if (!food.unit || macroKeys.some((key) => food.macros[key] === null))
      throw new HttpError(
        422,
        `${food.name} needs a measurement basis and all four nutrition values before it can be part of a meal.`,
      );
    if (food.unit !== item.unit)
      throw new HttpError(
        422,
        `${food.name} is measured in ${food.unit}. Enter its amount in ${food.unit}.`,
      );
    if (item.mode === "follows" && items[item.follows]?.mode !== "flexible")
      throw new HttpError(
        422,
        `${food.name} can only scale with a flexible ingredient of the same meal.`,
      );
    if (item.mode === "flexible") {
      if (item.maximum <= item.minimum)
        throw new HttpError(
          422,
          `The maximum of ${food.name} must be above its minimum.`,
        );
      if (item.quantity < item.minimum || item.quantity > item.maximum)
        throw new HttpError(
          422,
          `The saved amount of ${food.name} must lie between its minimum and maximum.`,
        );
    }
  }
}

/** Creates a meal, or replaces the one with this ID and revision. */
export function saveMeal(
  user: string,
  value: unknown,
  current?: { id: string; revision: unknown },
) {
  const input = parse(mealInput, value);
  return changeNutrition(user, async (db) => {
    const prior = current && (await matching(user, current));
    await checkItems(user, input.items);
    const id = prior?.id ?? randomUUID();
    await db.query(
      `INSERT INTO nutrition.meals (user_id,id,name,notes,revision,effort) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id,id) DO UPDATE SET name=excluded.name,notes=excluded.notes,
         revision=excluded.revision,effort=excluded.effort,updated_at=CURRENT_TIMESTAMP`,
      [
        user,
        id,
        input.name,
        input.notes ?? prior?.notes ?? "",
        randomUUID(),
        input.effort ?? prior?.effort ?? "normal",
      ],
    );
    await db.query(
      "DELETE FROM nutrition.meal_items WHERE user_id=$1 AND meal_id=$2",
      [user, id],
    );
    for (const [position, item] of input.items.entries()) {
      const range = item.mode === "flexible" ? item : undefined;
      await db.query(
        `INSERT INTO nutrition.meal_items (user_id,meal_id,position,food_id,unit,quantity,mode,minimum,maximum,step,follows)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          user,
          id,
          position,
          item.foodId.toLowerCase(),
          item.unit,
          item.quantity,
          item.mode,
          range?.minimum,
          range?.maximum,
          range?.step,
          item.mode === "follows" ? item.follows : null,
        ],
      );
    }
    return findMeal(user, id);
  });
}

async function matching(
  user: string,
  { id, revision }: { id: string; revision: unknown },
) {
  const meal = await findMeal(user, id);
  if (meal.revision !== revision)
    throw new HttpError(409, "This meal changed. Refresh and try again.");
  return meal;
}

/** Removes the template. Entries logged from it stay and only lose the link. */
export function deleteMeal(user: string, id: string, revision: unknown) {
  return changeNutrition(user, async (db) => {
    const meal = await matching(user, { id, revision });
    await db.query("DELETE FROM nutrition.meals WHERE user_id=$1 AND id=$2", [
      user,
      meal.id,
    ]);
    return meal.id;
  });
}

/** The ingredients of logged food with their default rules. */
export async function itemsFromEntries(user: string, ids: string[]) {
  const logged = [];
  for (const id of new Set(ids.map((id) => id.toLowerCase()))) {
    const entry = await findEntry(user, id);
    if (!entry.foodId || !entry.quantity)
      throw new HttpError(
        422,
        `${entry.name} has no food profile or amount and cannot be part of a meal.`,
      );
    const food = await findFood(user, entry.foodId);
    if (food.unit !== entry.unit)
      throw new HttpError(
        422,
        `${entry.name} was logged in ${entry.unit}, but its food is now measured in ${food.unit ?? "no unit"}.`,
      );
    logged.push({
      foodId: food.id,
      unit: food.unit,
      quantity: entry.quantity,
      kcal: ((food.macros.kcal ?? 0) * entry.quantity) / 100,
      piece:
        entry.loggedQuantity?.unit === "piece" ? food.amountPerPiece : null,
    });
  }
  const rules = defaultRules(logged);
  return logged.map(({ foodId, unit, quantity }, index) => ({
    foodId,
    unit,
    quantity,
    ...rules[index],
  }));
}
