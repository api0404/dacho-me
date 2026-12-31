// Where the nutrients of a personal food come from: its own values first, then
// its reference components. Both are read live, so they apply to past entries.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import {
  macroCodes,
  macroWarnings,
  presentMapping,
  readMappings,
  type Mapping,
  type MappingStatus,
} from "./components.js";
import { changeNutrition, findFood } from "./data.js";
import { contribution, precise, referenceNutrients } from "./nutrients.js";

export type OverrideInput = {
  code: string;
  /** Per 100 g or ml of the food. Null states that the amount is unknown. */
  value: number | null;
  source: string;
  status: MappingStatus;
};
export type Overrides = {
  foodId: string;
  unit: "g" | "ml";
  revision: string;
  food: { name: string };
  nutrients: OverrideInput[];
};
export type FoodNutrients = {
  name: string;
  mapping: Mapping | null;
  overrides: Overrides | null;
};

async function readOverrides(user: string, foodIds: string[]) {
  const { rows } = await postgresConnection().query<Overrides>(
    `
    SELECT s.food_id AS "foodId",s.unit,s.revision,jsonb_build_object('name',f.name) AS food,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('code',n.code,'value',n.value,
          'source',n.source,'status',n.status) ORDER BY n.code),'[]')
        FROM nutrition.food_nutrients n WHERE n.user_id=s.user_id AND n.food_id=s.food_id) AS nutrients
    FROM nutrition.food_nutrient_sets s JOIN nutrition.foods f ON f.user_id=s.user_id AND f.id=s.food_id
    WHERE s.user_id=$1 AND s.food_id=ANY($2::text[])
  `,
    [user, foodIds],
  );
  return new Map(rows.map((overrides) => [overrides.foodId, overrides]));
}

/** Foods without components and without own values are not in the result. */
export async function readFoodNutrients(
  user: string,
  foodIds: string[],
  nutrients: string[],
) {
  const [mappings, overrides] = await Promise.all([
    readMappings(user, foodIds, nutrients),
    readOverrides(user, foodIds),
  ]);
  return new Map<string, FoodNutrients>(
    [...new Set([...mappings.keys(), ...overrides.keys()])].map((id) => {
      const mapping = mappings.get(id) ?? null,
        own = overrides.get(id) ?? null;
      return [
        id,
        { name: (mapping ?? own)!.food.name, mapping, overrides: own },
      ];
    }),
  );
}

/** The saved values with the name and fixed unit of each nutrient. */
export async function presentOverrides(user: string, foodIds: string[]) {
  const overrides = await readOverrides(user, foodIds);
  const codes = [...overrides.values()].flatMap((item) =>
    item.nutrients.map(({ code }) => code),
  );
  const known = new Map(
    codes.length
      ? (await referenceNutrients(codes, true)).nutrients.map((item) => [
          item.code,
          item,
        ])
      : [],
  );
  return new Map(
    [...overrides].map(([id, { unit, revision, nutrients }]) => [
      id,
      {
        unit,
        revision,
        nutrients: nutrients.map(({ code, ...own }) => ({
          code,
          name: known.get(code)?.name ?? code,
          // Null while the reference data is missing.
          unit: known.get(code)?.unit ?? null,
          ...own,
        })),
      },
    ]),
  );
}

/** What the food editor shows. A food without any of it is not an error there. */
export async function readFoodComponents(user: string, foodId: string) {
  const food = await findFood(user, foodId);
  const overrides = (await presentOverrides(user, [food.id])).get(food.id);
  const mapping = (
    await readMappings(
      user,
      [food.id],
      overrides?.nutrients.map(({ code }) => code),
    )
  ).get(food.id);
  const reference = (code: string) => {
    // Per 100 g and per 100 ml are not comparable.
    if (!mapping || mapping.unit !== overrides!.unit) return null;
    const part = contribution(100, mapping, undefined, code);
    return part.any
      ? { value: precise(part.amount), complete: part.complete }
      : null;
  };
  return {
    mapping: mapping ? presentMapping(mapping) : null,
    macroWarnings: mapping ? macroWarnings(mapping) : [],
    overrides: overrides
      ? {
          ...overrides,
          nutrients: overrides.nutrients.map((item) => ({
            ...item,
            reference: reference(item.code),
          })),
        }
      : null,
  };
}

// The food profile holds these, and logged entries keep their own copy.
const profileCodes = new Set<string>([...Object.values(macroCodes), "ENERCJ"]);
const perGram: Record<string, number> = { g: 1, mg: 1e3, µg: 1e6, μg: 1e6 };

async function assertNutrients(nutrients: OverrideInput[], basis: "g" | "ml") {
  const codes = nutrients.map((item) => item.code);
  if (new Set(codes).size !== codes.length)
    throw new HttpError(400, "List each nutrient code once per food.");
  if (!codes.length) return;
  const profile = codes.filter((code) => profileCodes.has(code));
  if (profile.length)
    throw new HttpError(
      400,
      `Calories and macros belong to the food profile: ${profile.join(", ")}. Use save_nutrition_food.`,
    );
  const reference = await referenceNutrients(codes, true);
  if (!reference.release)
    throw new HttpError(
      422,
      "The reference data that defines nutrient codes and units is not installed.",
    );
  const known = new Map(reference.nutrients.map((item) => [item.code, item]));
  const unknown = codes.filter((code) => !known.has(code));
  if (unknown.length)
    throw new HttpError(
      422,
      `Unknown nutrient codes: ${unknown.join(", ")}. Use BLS component codes such as FE, MG or VITB12.`,
    );
  for (const { code, value } of nutrients) {
    if (value === null) continue;
    const { name, unit } = known.get(code)!;
    // 100 ml of a dense liquid weigh more than 100 g.
    const limit = (basis === "ml" ? 200 : 100) * (perGram[unit] ?? Infinity);
    if (!Number.isFinite(value) || value < 0 || value > limit)
      throw new HttpError(
        400,
        `${name} is given in ${unit} per 100 ${basis} and must be between 0 and ${limit}.`,
      );
  }
}

async function assertRevision(
  db: PoolClient,
  user: string,
  foodId: string,
  revision: string | undefined,
) {
  const { rows } = await db.query<{ revision: string }>(
    "SELECT revision FROM nutrition.food_nutrient_sets WHERE user_id=$1 AND food_id=$2",
    [user, foodId],
  );
  if (rows[0]?.revision !== revision)
    throw new HttpError(
      409,
      "The own nutrient values of this food changed. Read them again and use the latest revision.",
    );
}

/** Replaces all own values of a food. Macros and logged entries stay as they are. */
export function saveOverrides(
  user: string,
  input: {
    foodId: string;
    revision?: string;
    unit: "g" | "ml";
    nutrients: OverrideInput[];
  },
) {
  return changeNutrition(user, async (db) => {
    const food = await findFood(user, input.foodId);
    if (food.unit !== input.unit)
      throw new HttpError(
        422,
        food.unit
          ? `This food is measured in ${food.unit}. Supply the values per 100 ${food.unit}.`
          : "Give the food a gram or milliliter basis first.",
      );
    await assertNutrients(input.nutrients, input.unit);
    await assertRevision(db, user, food.id, input.revision);
    await db.query(
      "DELETE FROM nutrition.food_nutrient_sets WHERE user_id=$1 AND food_id=$2",
      [user, food.id],
    );
    if (!input.nutrients.length) return { overrides: null };
    await db.query(
      "INSERT INTO nutrition.food_nutrient_sets (user_id,food_id,unit,revision) VALUES ($1,$2,$3,$4)",
      [user, food.id, input.unit, randomUUID()],
    );
    await db.query(
      `
      INSERT INTO nutrition.food_nutrients (user_id,food_id,code,value,source,status)
      SELECT $1,$2,code,value,source,status FROM jsonb_to_recordset($3::jsonb)
        AS n(code text,value double precision,source text,status text)
    `,
      [user, food.id, JSON.stringify(input.nutrients)],
    );
    return {
      overrides: (await presentOverrides(user, [food.id])).get(food.id)!,
    };
  });
}

/** Removes one own value, so the reference components count again. */
export function resetOverride(
  user: string,
  foodId: string,
  code: string,
  revision: string | undefined,
) {
  return changeNutrition(user, async (db) => {
    const food = await findFood(user, foodId);
    await assertRevision(db, user, food.id, revision);
    const { rowCount } = await db.query(
      "DELETE FROM nutrition.food_nutrients WHERE user_id=$1 AND food_id=$2 AND code=$3",
      [user, food.id, code],
    );
    if (!rowCount) throw new HttpError(404, "This food has no such own value.");
    await db.query(
      `
      UPDATE nutrition.food_nutrient_sets SET revision=$3,updated_at=CURRENT_TIMESTAMP
      WHERE user_id=$1 AND food_id=$2
    `,
      [user, food.id, randomUUID()],
    );
    await db.query(
      `
      DELETE FROM nutrition.food_nutrient_sets s WHERE user_id=$1 AND food_id=$2
        AND NOT EXISTS (SELECT 1 FROM nutrition.food_nutrients n
          WHERE n.user_id=s.user_id AND n.food_id=s.food_id)
    `,
      [user, food.id],
    );
    return readFoodComponents(user, food.id);
  });
}
