import { randomUUID } from "node:crypto";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import {
  changeNutrition,
  findFood,
  macroKeys,
  type Food,
  type Macros,
} from "./data.js";

export const mappingStatuses = ["estimated", "verified"] as const;
export type MappingStatus = (typeof mappingStatuses)[number];
export type ComponentInput = { code: string; grams: number };
/** A trace was detected or tested for, but is too small to quantify. */
export type Reading = { amount: number; trace: boolean };
type StoredValue = { value: number | null; raw?: string | null };
export type Mapping = {
  foodId: string;
  unit: "g" | "ml";
  status: MappingStatus;
  revision: string;
  food: { name: string; unit: string | null; macros: Macros };
  components: {
    code: string;
    grams: number;
    /** Null when the current reference release does not contain the code. */
    name: string | null;
    values: Record<string, StoredValue | null>;
  }[];
};

export const macroCodes = {
  kcal: "ENERCC",
  protein: "PROT625",
  carbs: "CHO",
  fat: "FAT",
} as const;

// BLS 4.0 writes TR, <LOD, <LOQ and "<LOD or <LOQ"; "-" means no information.
// prepare-bls.py keeps that text in raw and rejects markers it does not know.
const traceMarker = /^(?:TR|<.+)$/i;

/** Null means the reference has no information, which is different from zero. */
export function readValue(
  stored: StoredValue | null | undefined,
): Reading | null {
  if (typeof stored?.value === "number")
    return { amount: stored.value, trace: false };
  return stored?.raw && traceMarker.test(stored.raw.trim())
    ? { amount: 0, trace: true }
    : null;
}

/** Mappings by food ID, with the reference values of the requested nutrients. */
export async function readMappings(
  user: string,
  foodIds: string[],
  nutrients: string[] = [],
) {
  const { rows } = await postgresConnection().query<Mapping>(
    `
    SELECT m.food_id AS "foodId",m.unit,m.status,m.revision,
      jsonb_build_object('name',f.name,'unit',f.unit,'macros',
        jsonb_build_object('kcal',f.kcal,'protein',f.protein,'carbs',f.carbs,'fat',f.fat)) AS food,
      coalesce((
        SELECT jsonb_agg(jsonb_build_object('code',c.bls_code,'grams',c.grams,'name',b.name,'values',coalesce((
          SELECT jsonb_object_agg(n.key,jsonb_build_object('value',n.value->'value','raw',n.value->'raw'))
          FROM jsonb_each(b.nutrients) n WHERE n.key=ANY($3::text[])),'{}')) ORDER BY c.grams DESC,c.bls_code)
        FROM nutrition.food_components c LEFT JOIN nutrition.bls_foods b ON b.code=c.bls_code
        WHERE c.user_id=m.user_id AND c.food_id=m.food_id),'[]') AS components
    FROM nutrition.food_mappings m JOIN nutrition.foods f ON f.user_id=m.user_id AND f.id=m.food_id
    WHERE m.user_id=$1 AND m.food_id=ANY($2::text[])
  `,
    [user, foodIds, [...new Set([...Object.values(macroCodes), ...nutrients])]],
  );
  return new Map(rows.map((mapping) => [mapping.foodId, mapping]));
}

export const presentMapping = (mapping: Mapping) => ({
  unit: mapping.unit,
  status: mapping.status,
  revision: mapping.revision,
  components: mapping.components.map(({ code, grams, name }) => ({
    code,
    grams,
    name,
  })),
});

const round = (value: number) => Math.round(value * 10) / 10;

/** Large differences between the food's own macros and its components. */
export function macroWarnings({ food, unit, components }: Mapping) {
  if (food.unit !== unit) return [];
  return macroKeys.flatMap((macro) => {
    const expected = food.macros[macro];
    const readings = components.map(({ grams, values }) => {
      const reading = readValue(values[macroCodes[macro]]);
      return reading && (reading.amount * grams) / 100;
    });
    if (expected === null || readings.some((value) => value === null))
      return [];
    const actual = readings.reduce<number>((sum, value) => sum + value!, 0);
    const tolerance = Math.max(macro === "kcal" ? 20 : 3, expected * 0.2);
    return Math.abs(actual - expected) > tolerance
      ? [{ macro, food: round(expected), components: round(actual) }]
      : [];
  });
}

export async function readMapping(user: string, foodId: string) {
  const mapping = (await readMappings(user, [foodId])).get(foodId);
  if (!mapping) throw new HttpError(404, "This food has no components yet.");
  return {
    mapping: presentMapping(mapping),
    macroWarnings: macroWarnings(mapping),
  };
}

/** What the food editor shows. A food without a mapping is not an error there. */
export async function readFoodComponents(user: string, foodId: string) {
  const food = await findFood(user, foodId);
  const mapping = (await readMappings(user, [food.id])).get(food.id);
  return {
    mapping: mapping ? presentMapping(mapping) : null,
    macroWarnings: mapping ? macroWarnings(mapping) : [],
  };
}

async function assertCodes(components: ComponentInput[]) {
  const codes = components.map((component) => component.code);
  if (new Set(codes).size !== codes.length)
    throw new HttpError(400, "List each reference code once per food.");
  if (!codes.length) return;
  const { rows } = await postgresConnection().query<{ code: string }>(
    "SELECT code FROM nutrition.bls_foods WHERE code=ANY($1::text[])",
    [codes],
  );
  const known = new Set(rows.map((row) => row.code));
  const unknown = codes.filter((code) => !known.has(code));
  if (unknown.length)
    throw new HttpError(
      422,
      `Unknown reference codes: ${unknown.join(", ")}. Use search_reference_foods.`,
    );
}

/** Replaces the whole mapping. Food macros and logged entries stay as they are. */
export function saveComponents(
  user: string,
  input: {
    foodId: string;
    revision?: string;
    unit: "g" | "ml";
    status: MappingStatus;
    components: ComponentInput[];
  },
) {
  return changeNutrition(user, async (db) => {
    const food: Food = await findFood(user, input.foodId);
    if (food.unit !== input.unit)
      throw new HttpError(
        422,
        food.unit
          ? `This food is measured in ${food.unit}. Supply the grams per 100 ${food.unit}.`
          : "Give the food a gram or milliliter basis first.",
      );
    if (!input.components.length && input.status !== "verified")
      throw new HttpError(
        400,
        "An empty component list states that the food adds no nutrients, so its status must be verified.",
      );
    if (input.components.some(({ grams }) => !(grams > 0 && grams <= 1000)))
      throw new HttpError(400, "Component grams must be between 0 and 1000.");
    await assertCodes(input.components);
    const current = (
      await db.query<{ revision: string }>(
        "SELECT revision FROM nutrition.food_mappings WHERE user_id=$1 AND food_id=$2",
        [user, food.id],
      )
    ).rows[0];
    if (current?.revision !== input.revision)
      throw new HttpError(
        409,
        "The components of this food changed. Read them with search_nutrition_foods and use the latest revision.",
      );
    await db.query(
      `
      INSERT INTO nutrition.food_mappings (user_id,food_id,unit,status,revision) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (user_id,food_id) DO UPDATE SET unit=excluded.unit,status=excluded.status,
        revision=excluded.revision,updated_at=CURRENT_TIMESTAMP
    `,
      [user, food.id, input.unit, input.status, randomUUID()],
    );
    await db.query(
      "DELETE FROM nutrition.food_components WHERE user_id=$1 AND food_id=$2",
      [user, food.id],
    );
    await db.query(
      `
      INSERT INTO nutrition.food_components (user_id,food_id,bls_code,grams)
      SELECT $1,$2,code,grams FROM jsonb_to_recordset($3::jsonb) AS c(code text,grams double precision)
    `,
      [user, food.id, JSON.stringify(input.components)],
    );
    return readMapping(user, food.id);
  });
}
