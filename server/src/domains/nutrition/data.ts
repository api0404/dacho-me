import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import { journalEvent } from "../journal/events.js";
import { randomUUID } from "node:crypto";
import { dayOf, validDay, wallClock } from "../../shared/calendar.js";
import { amount, object, str } from "../../shared/validation.js";
import { HttpError } from "../../shared/errors.js";
import { defaultSnackPortion } from "./meal-fit.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";

export { dayOf, shiftDay, today, validDay } from "../../shared/calendar.js";
export { object } from "../../shared/validation.js";
export const macroKeys = ["kcal", "protein", "carbs", "fat"] as const;
export type Macros = Record<(typeof macroKeys)[number], number | null>;
export const quantityUnits = [
  "g",
  "kg",
  "ml",
  "l",
  "piece",
  "serving",
] as const;
export type LoggedQuantity = {
  value: number;
  unit: (typeof quantityUnits)[number];
  baseAmountPerUnit: number;
  estimated: boolean;
};

type Food = {
  id: string;
  name: string;
  brand: string;
  category: string;
  unit: "g" | "ml" | null;
  macros: Macros;
  source: string;
  notes: string;
  favorite: boolean;
  /** May fill up a suggested meal. */
  snack: boolean;
  /** Its portion as a snack, in the unit. Null while the default applies. */
  snackMinimum: number | null;
  snackMaximum: number | null;
  typical: number | null;
  mentions: number;
  amountPerPiece: number | null;
  revision: string;
};
type Entry = {
  id: string;
  name: string;
  foodId: string | null;
  day: string;
  quantity: number | null;
  unit: string;
  macros: Macros;
  quantityStatus: string;
  source: string;
  notes: string;
  revision: string;
  createdAt: string;
  loggedQuantity: LoggedQuantity | null;
  consumedAt: string | null;
  bookingId: string | null;
  /** The saved meal it was logged with, until that meal is deleted. */
  mealId: string | null;
  mealName: string | null;
};
type Day = { day: string; completeness: string; confidence: string };
type Json = Record<string, unknown>;
export type { Entry, Food };

export function baseQuantity(
  food: Pick<Food, "unit"> & { amountPerPiece?: number | null },
  input: {
    value: number;
    unit: (typeof quantityUnits)[number];
    baseAmountPerUnit?: number;
    estimated?: boolean;
  },
) {
  if (!food.unit)
    throw new HttpError(422, "Choose a food with a gram or milliliter basis.");
  let factor: number;
  if (input.unit === "piece" || input.unit === "serving") {
    const conversion =
      input.baseAmountPerUnit ??
      (input.unit === "piece" ? food.amountPerPiece : null);
    if (!conversion || conversion <= 0)
      throw new HttpError(
        422,
        "Supply the grams or milliliters per item, or log the estimated total in the food’s base unit.",
      );
    factor = conversion;
  } else {
    const expected = input.unit === "g" || input.unit === "kg" ? "g" : "ml";
    if (expected !== food.unit || input.baseAmountPerUnit !== undefined)
      throw new HttpError(
        422,
        "Use a unit compatible with the food profile. Convert between mass and volume only when you have a conversion.",
      );
    factor = input.unit === "kg" || input.unit === "l" ? 1000 : 1;
  }
  return {
    value: Math.round(input.value * factor * 1_000_000) / 1_000_000,
    recorded: {
      value: input.value,
      unit: input.unit,
      baseAmountPerUnit: factor,
      estimated: input.estimated ?? false,
    },
  };
}

const macroColumns =
  "jsonb_build_object('kcal',kcal,'protein',protein,'carbs',carbs,'fat',fat) AS macros";
const foodColumns = `id,name,brand,category,unit,${macroColumns},source,notes,favorite,snack,typical,mentions,
  amount_per_piece AS "amountPerPiece",snack_minimum AS "snackMinimum",snack_maximum AS "snackMaximum",revision`;
const entryColumns = `id,name,food_id AS "foodId",day::text AS day,quantity,unit,${macroColumns},
  quantity_status AS "quantityStatus",source,notes,revision,created_at AS "createdAt",consumed_at AS "consumedAt",
  booking_id AS "bookingId",meal_id AS "mealId",
  (SELECT meal.name FROM nutrition.meals meal WHERE meal.user_id=entries.user_id AND meal.id=entries.meal_id) AS "mealName",
  CASE WHEN logged_value IS NOT NULL THEN jsonb_build_object('value',logged_value,
    'unit',logged_unit,'baseAmountPerUnit',logged_multiplier,'estimated',logged_estimated) END AS "loggedQuantity"`;

type EntryRow = Omit<Entry, "createdAt" | "consumedAt"> & {
  createdAt: Date;
  consumedAt: Date | null;
};
const presentEntry = (row: EntryRow): Entry => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  consumedAt: row.consumedAt?.toISOString() ?? null,
});

export function changeNutrition<T>(
  user: string,
  operation: (client: import("pg").PoolClient) => Promise<T>,
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "nutrition:" + user,
    ]);
    return operation(db);
  });
}

function recordId(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    throw new HttpError(400, "Invalid record ID.");
  return value.toLowerCase();
}

export async function findFood(user: string, rawId: unknown) {
  const {
    rows: [food],
  } = await postgresConnection().query<Food>(
    `SELECT ${foodColumns} FROM nutrition.foods WHERE user_id=$1 AND id=$2`,
    [user, recordId(rawId)],
  );
  if (!food) throw new HttpError(404, "Food not found.");
  return food;
}

export async function catalog(user: string) {
  return (
    await postgresConnection().query<Food>(
      `SELECT ${foodColumns} FROM nutrition.foods WHERE user_id=$1`,
      [user],
    )
  ).rows;
}

/**
 * The portion a food is suggested in as a snack. What is left out keeps its
 * saved value, and a food that becomes a snack without one gets the default.
 */
function snackPortion(
  input: Json,
  food: {
    unit: "g" | "ml";
    kcal: number | null;
    amountPerPiece: number | null;
  },
  saved: Pick<Food, "snackMinimum" | "snackMaximum"> | undefined,
  snack: boolean,
) {
  const given = (value: unknown, current: number | null | undefined) =>
    value === undefined
      ? (current ?? null)
      : value === null
        ? null
        : amount(value, 100_000, 0.01);
  let minimum = given(input.snackMinimum, saved?.snackMinimum),
    maximum = given(input.snackMaximum, saved?.snackMaximum);
  if (minimum === null && maximum === null && !snack)
    return { minimum, maximum };
  const usual = defaultSnackPortion(food);
  minimum ??= Math.min(usual.minimum, maximum ?? Infinity);
  maximum ??= Math.max(usual.maximum, minimum);
  if (minimum > maximum)
    throw new HttpError(
      422,
      "The smallest snack portion cannot be larger than the largest one.",
    );
  return { minimum, maximum };
}

export async function saveFood(
  user: string,
  input: Json,
  foodId?: string,
  revision?: string,
) {
  if (input.unit !== "g" && input.unit !== "ml")
    throw new HttpError(400, "Choose grams or milliliters.");
  const source = str(input.source, 40, true);
  if (!["Etikett", "Standardwert", "Schätzung"].includes(source))
    throw new HttpError(400, "Choose the source of the estimates.");
  const macros = object(input.macros);
  const values = macroKeys.map((key) =>
    amount(macros[key], key === "kcal" ? 1000 : 100),
  );
  const name = str(input.name, 150, true),
    brand = str(input.brand, 100),
    category = str(input.category, 80),
    notes = str(input.notes, 800);
  return changeNutrition(user, async () => {
    const current =
      foodId === undefined ? undefined : await findFood(user, foodId);
    if (revision !== undefined && current?.revision !== revision)
      throw new HttpError(
        409,
        "The profile changed. Search again to get the latest revision.",
      );
    const sameUnit = current?.unit === input.unit;
    const typical =
      input.typical === undefined
        ? sameUnit
          ? (current?.typical ?? null)
          : null
        : input.typical === null
          ? null
          : amount(input.typical, 100_000, 0.01);
    const perPiece =
      input.amountPerPiece === undefined
        ? sameUnit
          ? (current?.amountPerPiece ?? null)
          : null
        : input.amountPerPiece === null
          ? null
          : amount(input.amountPerPiece, 100_000, 0.01);
    const snack =
      input.snack === undefined
        ? (current?.snack ?? false)
        : input.snack === true;
    const portion = snackPortion(
      input,
      {
        unit: input.unit as "g" | "ml",
        kcal: values[0],
        amountPerPiece: perPiece,
      },
      sameUnit ? current : undefined,
      snack,
    );
    const {
      rows: [food],
    } = await postgresConnection().query<Food>(
      `
      INSERT INTO nutrition.foods (user_id,id,name,brand,category,unit,kcal,protein,carbs,fat,source,notes,
        favorite,typical,mentions,amount_per_piece,revision,snack,snack_minimum,snack_maximum)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
      ON CONFLICT (user_id,id) DO UPDATE SET name=excluded.name,brand=excluded.brand,category=excluded.category,
        unit=excluded.unit,kcal=excluded.kcal,protein=excluded.protein,carbs=excluded.carbs,fat=excluded.fat,
        source=excluded.source,notes=excluded.notes,favorite=excluded.favorite,typical=excluded.typical,
        amount_per_piece=excluded.amount_per_piece,revision=excluded.revision,snack=excluded.snack,
        snack_minimum=excluded.snack_minimum,snack_maximum=excluded.snack_maximum
      RETURNING ${foodColumns}
    `,
      [
        user,
        current?.id ?? randomUUID(),
        name,
        brand,
        category,
        input.unit,
        ...values,
        source,
        notes,
        input.favorite === undefined
          ? (current?.favorite ?? false)
          : input.favorite === true,
        typical,
        current?.mentions ?? 0,
        perPiece,
        randomUUID(),
        snack,
        portion.minimum,
        portion.maximum,
      ],
    );
    return food!;
  });
}

export async function range(user: string, start: string, end: string) {
  const { rows } = await postgresConnection().query<EntryRow>(
    `
    SELECT ${entryColumns} FROM nutrition.entries WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY day,created_at,id
  `,
    [user, start, end],
  );
  return rows.map(presentEntry);
}

/** The amounts each food was logged with, most frequent first. */
export async function loggedPortions(user: string, start: string, end: string) {
  return (
    await postgresConnection().query<{
      foodId: string;
      unit: string;
      pieces: number | null;
      quantity: number;
    }>(
      `
    SELECT food_id AS "foodId",unit,CASE WHEN logged_unit='piece' THEN logged_value END AS pieces,
      (array_agg(quantity ORDER BY day DESC,created_at DESC))[1] AS quantity
    FROM nutrition.entries WHERE user_id=$1 AND day BETWEEN $2 AND $3 AND food_id IS NOT NULL AND quantity>0
    GROUP BY food_id,unit,CASE WHEN logged_unit='piece' THEN logged_value END,
      CASE WHEN logged_unit='piece' THEN NULL ELSE quantity END
    ORDER BY count(*) DESC,max(day) DESC,4
  `,
      [user, start, end],
    )
  ).rows;
}

export async function dayStates(user: string, start: string, end: string) {
  return (
    await postgresConnection().query<Day>(
      `
    SELECT day::text AS day,completeness,confidence FROM nutrition.days WHERE user_id=$1 AND day BETWEEN $2 AND $3
  `,
      [user, start, end],
    )
  ).rows;
}

export async function setDayComplete(
  user: string,
  day: string,
  complete: boolean,
) {
  return changeNutrition(user, async (client) => {
    const prior = (
      await client.query<{ completeness: string }>(
        "SELECT completeness FROM nutrition.days WHERE user_id=$1 AND day=$2 FOR UPDATE",
        [user, day],
      )
    ).rows[0];
    const result = await postgresConnection().query(
      `
      UPDATE nutrition.days SET completeness=$1 WHERE user_id=$2 AND day=$3
        AND EXISTS (SELECT 1 FROM nutrition.entries WHERE user_id=$2 AND day=$3)
    `,
      [complete ? "Vollständig" : "Unvollständig", user, day],
    );
    if (!result.rowCount)
      throw new HttpError(
        422,
        "Log food before changing the completion status.",
      );
    if (complete && prior?.completeness !== "Vollständig")
      await journalEvent(client, user, "nutrition_complete", day, day);
  });
}

export function entryTime(day: string, value: unknown, timezone?: string) {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value)) ||
    dayOf(value, timezone) !== day
  )
    throw new HttpError(
      400,
      "consumedAt must include a timezone and fall on the specified day in the account calendar.",
    );
  return new Date(value).toISOString();
}

/** A meal time entered as a wall-clock time in the account calendar. */
export function mealTime(day: string, value: unknown, timezone: string) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new HttpError(400, "Enter the time as HH:MM.");
  const clock = wallClock(timezone);
  const stamp = clock.at(day, value);
  if (clock.dayAt(stamp) !== day)
    throw new HttpError(400, "This time does not exist on the chosen day.");
  return new Date(stamp).toISOString();
}

const scaled = (macros: Macros, factor: number) =>
  macroKeys.map((key) =>
    macros[key] === null ? null : Math.round(macros[key] * factor * 100) / 100,
  );
const sourceFrom = (food: Food) =>
  food.source === "Schätzung" ? "Schätzung" : "Manuell";

async function ensureDay(user: string, day: string) {
  await postgresConnection().query(
    "INSERT INTO nutrition.days (user_id,day) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [user, day],
  );
}

export async function findEntry(user: string, rawId: unknown) {
  const {
    rows: [row],
  } = await postgresConnection().query<EntryRow>(
    `SELECT ${entryColumns} FROM nutrition.entries WHERE user_id=$1 AND id=$2`,
    [user, recordId(rawId)],
  );
  if (!row) throw new HttpError(404, "Entry not found.");
  return presentEntry(row);
}

/**
 * With `eatenNow`, an entry for today without a time was eaten now. An earlier
 * day says nothing about its time.
 */
export function createEntry(
  user: string,
  input: Json,
  logged?: LoggedQuantity,
  { eatenNow = false, mealId }: { eatenNow?: boolean; mealId?: string } = {},
) {
  const booking = recordId(input.bookingId),
    foodId = recordId(input.foodId),
    day = validDay(input.day);
  const quantity = amount(input.quantity, 100_000, 0.01);
  const notes = input.notes === undefined ? "" : str(input.notes, 800);
  return changeNutrition(user, async () => {
    const timezone = await accountTimezone(user);
    const now = new Date().toISOString();
    const untimed =
      eatenNow && input.time === undefined && input.consumedAt === undefined;
    const stamp = untimed
      ? dayOf(now, timezone) === day
        ? now
        : null
      : input.time === undefined
        ? entryTime(day, input.consumedAt, timezone)
        : mealTime(day, input.time, timezone);
    const db = postgresConnection();
    const {
      rows: [prior],
    } = await db.query<EntryRow>(
      `
      SELECT ${entryColumns} FROM nutrition.entries WHERE user_id=$1 AND booking_id=$2 ORDER BY created_at,id LIMIT 1
    `,
      [user, booking],
    );
    if (prior) {
      const current = presentEntry(prior);
      if (
        current.foodId !== foodId ||
        current.day !== day ||
        current.quantity !== quantity ||
        current.notes !== notes ||
        // A retry comes later, so the time it would get now cannot match.
        (!untimed && current.consumedAt !== stamp) ||
        current.quantityStatus !==
          (input.estimated === true ? "Geschätzt" : "Genau")
      )
        throw new HttpError(
          409,
          "This booking was already saved with different details.",
        );
      return current;
    }
    const food = await findFood(user, foodId);
    if (!food.unit || macroKeys.some((key) => food.macros[key] === null))
      throw new HttpError(
        422,
        "This food needs a measurement basis and all four nutrition values before it can be logged.",
      );
    await ensureDay(user, day);
    const {
      rows: [entry],
    } = await db.query<EntryRow>(
      `
      INSERT INTO nutrition.entries (user_id,id,food_id,day,consumed_at,name,quantity,unit,kcal,protein,carbs,fat,
        quantity_status,source,notes,logged_value,logged_unit,logged_multiplier,logged_estimated,booking_id,revision,meal_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      RETURNING ${entryColumns}
    `,
      [
        user,
        randomUUID(),
        foodId,
        day,
        stamp,
        food.name,
        quantity,
        food.unit,
        ...scaled(food.macros, quantity / 100),
        input.estimated === true ? "Geschätzt" : "Genau",
        sourceFrom(food),
        notes,
        logged?.value,
        logged?.unit,
        logged?.baseAmountPerUnit,
        logged?.estimated,
        booking,
        randomUUID(),
        mealId,
      ],
    );
    // Asked for once: a food without a piece size keeps the one from its first count.
    if (logged?.unit === "piece" && input.amountPerPiece !== undefined)
      await db.query(
        `UPDATE nutrition.foods SET amount_per_piece=$3,revision=$4
         WHERE user_id=$1 AND id=$2 AND amount_per_piece IS NULL`,
        [user, foodId, logged.baseAmountPerUnit, randomUUID()],
      );
    return presentEntry(entry!);
  });
}

export function editEntry(
  user: string,
  id: string,
  input: Json,
  recorded?: LoggedQuantity,
) {
  return changeNutrition(user, async () => {
    const entry = await findEntry(user, id);
    if (entry.revision !== input.revision)
      throw new HttpError(409, "This entry changed. Refresh and try again.");
    const foodId =
      input.foodId === undefined ? entry.foodId : recordId(input.foodId);
    const replacement = foodId !== entry.foodId;
    const day = input.day === undefined ? entry.day : validDay(input.day);
    const stamp =
      input.time !== undefined
        ? mealTime(day, input.time, await accountTimezone(user))
        : input.consumedAt === undefined
          ? day === entry.day
            ? entry.consumedAt
            : null
          : day === entry.day && input.consumedAt === entry.consumedAt
            ? entry.consumedAt
            : entryTime(day, input.consumedAt, await accountTimezone(user));
    const notes =
      input.notes === undefined ? entry.notes : str(input.notes, 800);
    const quantity =
      input.quantity === undefined
        ? entry.quantity
        : amount(input.quantity, 100_000, 0.01);
    const status =
      input.estimated === undefined
        ? quantity !== entry.quantity
          ? "Genau"
          : entry.quantityStatus
        : input.estimated === true
          ? "Geschätzt"
          : "Genau";
    const basisChanged = input.unit !== undefined && input.unit !== entry.unit;
    if (
      input.refreshMacros !== undefined &&
      typeof input.refreshMacros !== "boolean"
    )
      throw new HttpError(400, "refreshMacros must be a boolean.");
    const refresh = input.refreshMacros === true;
    const measurementChanged =
      replacement || basisChanged || quantity !== entry.quantity;
    const recalculate = measurementChanged || refresh;
    // Refreshing nutrition alone must not discard the original portion conversion.
    const original = measurementChanged ? null : entry.loggedQuantity;
    const measured =
      recorded ??
      (original && input.estimated !== undefined
        ? { ...original, estimated: input.estimated === true }
        : original);
    let macros = macroKeys.map((key) => entry.macros[key]);
    let { name, unit, source } = entry;
    if (recalculate) {
      if (quantity === null) throw new HttpError(422, "Enter a quantity.");
      if (
        !refresh &&
        !replacement &&
        !basisChanged &&
        entry.quantity &&
        macroKeys.every((key) => entry.macros[key] !== null)
      )
        macros = scaled(entry.macros, quantity / entry.quantity);
      else {
        if (refresh && !foodId)
          throw new HttpError(
            422,
            "Select a food profile before refreshing nutrition values.",
          );
        const food = foodId ? await findFood(user, foodId) : null;
        if (
          !food?.unit ||
          macroKeys.some((key) => food.macros[key] === null) ||
          (input.unit !== undefined
            ? input.unit !== food.unit
            : !replacement && entry.unit !== food.unit)
        )
          throw new HttpError(
            422,
            "This food lacks a supported measurement basis or nutrition values.",
          );
        macros = scaled(food.macros, quantity / 100);
        unit = food.unit;
        if (replacement) name = food.name;
        if (replacement || refresh) source = sourceFrom(food);
      }
    }
    if (
      !recalculate &&
      day === entry.day &&
      stamp === entry.consumedAt &&
      notes === entry.notes &&
      status === entry.quantityStatus &&
      JSON.stringify(measured) === JSON.stringify(entry.loggedQuantity)
    )
      return entry;
    await ensureDay(user, day);
    const {
      rows: [updated],
    } = await postgresConnection().query<EntryRow>(
      `
      UPDATE nutrition.entries SET food_id=$1,day=$2,consumed_at=$3,name=$4,quantity=$5,unit=$6,kcal=$7,protein=$8,carbs=$9,
        fat=$10,quantity_status=$11,source=$12,notes=$13,logged_value=$14,logged_unit=$15,logged_multiplier=$16,
        logged_estimated=$17,revision=$18 WHERE user_id=$19 AND id=$20 RETURNING ${entryColumns}
    `,
      [
        foodId,
        day,
        stamp,
        name,
        quantity,
        unit,
        ...macros,
        status,
        source,
        notes,
        measured?.value,
        measured?.unit,
        measured?.baseAmountPerUnit,
        measured?.estimated,
        randomUUID(),
        user,
        entry.id,
      ],
    );
    return presentEntry(updated!);
  });
}

/** Converts an optional count of pieces from the web form to the base unit. */
export async function measuredInput(user: string, input: Json, id?: string) {
  if (input.pieces === undefined) return { input };
  const foodId =
    input.foodId ??
    (id === undefined ? null : (await findEntry(user, id)).foodId);
  const food = await findFood(user, foodId);
  // The size someone saw or entered when they logged; it never replaces a saved one.
  const stated =
    id !== undefined || input.amountPerPiece === undefined
      ? null
      : amount(input.amountPerPiece, 100_000, 0.01);
  if (stated !== null && (food.amountPerPiece ?? stated) !== stated)
    throw new HttpError(
      409,
      "The amount per piece of this food changed. Check the total and try again.",
    );
  const { value, recorded } = baseQuantity(
    { unit: food.unit, amountPerPiece: food.amountPerPiece ?? stated },
    {
      value: amount(input.pieces, 1000, 0.01),
      unit: "piece",
      estimated: input.estimated === true,
    },
  );
  return { input: { ...input, quantity: value }, recorded };
}

export function deleteEntry(user: string, id: string, revision: unknown) {
  return changeNutrition(user, async () => {
    const entry = await findEntry(user, id);
    if (entry.revision !== revision)
      throw new HttpError(409, "This entry changed. Refresh and try again.");
    await postgresConnection().query(
      "DELETE FROM nutrition.entries WHERE user_id=$1 AND id=$2",
      [user, entry.id],
    );
    return entry.day;
  });
}

export const nutritionDayComplete = (status: string) =>
  status === "Vollständig" || status === "Wahrscheinlich vollständig";

export function summarize(day: string, entries: Entry[], log?: Day) {
  const totals = Object.fromEntries(
    macroKeys.map((key) => {
      const values = entries.flatMap((entry) =>
        entry.macros[key] === null ? [] : [entry.macros[key]],
      );
      return [
        key,
        values.length
          ? Math.round(values.reduce((sum, value) => sum + value, 0) * 100) /
            100
          : null,
      ];
    }),
  ) as Macros;
  const stored = log?.completeness ?? "";
  const completeness =
    entries.length && (!stored || stored === "Teilweise")
      ? "Vollständig"
      : stored;
  const partial =
    entries.length > 0 &&
    (!nutritionDayComplete(completeness) ||
      entries.some(
        (entry) =>
          entry.quantityStatus !== "Genau" ||
          entry.source === "Schätzung" ||
          macroKeys.some((key) => entry.macros[key] === null),
      ));
  return {
    day,
    count: entries.length,
    totals,
    completeness,
    confidence: log?.confidence ?? "",
    partial,
  };
}

const defaultGoals = { kcal: 3250, protein: 180, fat: 100 };
const goalsWithCarbs = (goals: typeof defaultGoals) => ({
  ...goals,
  carbs: Math.round((goals.kcal - 4 * goals.protein - 9 * goals.fat) / 4),
});
export async function readGoals(user: string) {
  const {
    rows: [goals],
  } = await postgresConnection().query<typeof defaultGoals>(
    "SELECT kcal,protein,fat FROM nutrition.targets WHERE user_id=$1",
    [user],
  );
  return goalsWithCarbs(goals ?? defaultGoals);
}

export async function targetHistory(user: string) {
  return (
    await postgresConnection().query<{
      effectiveDay: string;
      targets: ReturnType<typeof goalsWithCarbs>;
    }>(
      `
    SELECT effective_day::text AS "effectiveDay",jsonb_build_object('kcal',kcal,'protein',protein,'carbs',carbs,'fat',fat) AS targets
    FROM nutrition.target_history WHERE user_id=$1 ORDER BY effective_day,changed_at
  `,
      [user],
    )
  ).rows;
}

export function setGoals(user: string, input: Json, partial = false) {
  return changeNutrition(user, async () => {
    const previous = await readGoals(user);
    const values = partial
      ? {
          ...previous,
          ...Object.fromEntries(
            Object.entries(input).filter(([, value]) => value !== undefined),
          ),
        }
      : input;
    const goals = {
      kcal: amount(values.kcal, 20_000, 1),
      protein: amount(values.protein, 1000),
      fat: amount(values.fat, 1000),
    };
    if (goals.protein * 4 + goals.fat * 9 > goals.kcal)
      throw new HttpError(
        422,
        "Calories must cover the protein and fat targets before carbs can be calculated.",
      );
    const result = goalsWithCarbs(goals);
    const db = postgresConnection(),
      effectiveDate = await accountToday(user);
    if (macroKeys.some((key) => previous[key] !== result[key])) {
      await db.query(
        `
        INSERT INTO nutrition.targets (user_id,kcal,protein,fat) VALUES ($1,$2,$3,$4)
        ON CONFLICT (user_id) DO UPDATE SET kcal=excluded.kcal,protein=excluded.protein,fat=excluded.fat
      `,
        [user, goals.kcal, goals.protein, goals.fat],
      );
      await db.query(
        `
        INSERT INTO nutrition.target_history (user_id,effective_day,kcal,protein,carbs,fat) VALUES ($1,$2,$3,$4,$5,$6)
      `,
        [
          user,
          effectiveDate,
          goals.kcal,
          goals.protein,
          result.carbs,
          goals.fat,
        ],
      );
    }
    return { previous, goals: result, effectiveDate };
  });
}
