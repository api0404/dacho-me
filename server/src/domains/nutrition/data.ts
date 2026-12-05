import { amount, createOnce, dayOf, object, scopedPage, shift, str, today, validDay } from "../../shared/notion-data.js";
export { amount, createOnce, dayOf, object, scopedPage, shift, str, today, validDay } from "../../shared/notion-data.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { serialize } from "../../shared/serialize.js";
export { serialize } from "../../shared/serialize.js";
import { Notion, dateFilter, number, plain, relation, select, text, uuid, type Page, type Json } from "../integrations/notion/client.js";
import { goalFields, requestProperty, saveSources, type Sources } from "./settings.js";

const property = (page: Page, name: string) => page.properties[name];
const label = (page: Page, name: string) => property(page, name)?.select?.name ?? "";
const numeric = (page: Page, name: string) => property(page, name)?.number ?? null;
const title = (page: Page, name: string) => plain(property(page, name)?.title);
const rich = (page: Page, name: string) => plain(property(page, name)?.rich_text);
const dayFor = (page: Page) => dayOf(property(page, "Datum")?.date?.start);
const related = (page: Page, name: string) => {
  const items = property(page, name)?.relation;
  return Array.isArray(items) ? items[0]?.id ?? null : null;
};
const macroNames = {
  kcal: "Kalorien (kcal)", protein: "Protein (g)", carbs: "Kohlenhydrate (g)", fat: "Fett (g)",
} as const;
const catalogNames = {
  kcal: "kcal/100", protein: "Protein/100 (g)", carbs: "Kohlenhydrate/100 (g)", fat: "Fett/100 (g)",
} as const;
export const macroKeys = ["kcal", "protein", "carbs", "fat"] as const;
export const pieceProperty = "Menge pro Stück";
export const loggedQuantityProperty = "dacho.me Erfasste Menge";
export const quantityUnits = ["g", "kg", "ml", "l", "piece", "serving"] as const;
export type LoggedQuantity = {
  value: number; unit: typeof quantityUnits[number]; baseAmountPerUnit: number; estimated: boolean;
};

function loggedQuantity(page: Page): LoggedQuantity | null {
  try {
    const value = JSON.parse(rich(page, loggedQuantityProperty)) as LoggedQuantity | null;
    if (value && Number.isFinite(value.value) && value.value > 0 && quantityUnits.includes(value.unit) &&
        Number.isFinite(value.baseAmountPerUnit) && value.baseAmountPerUnit > 0 && typeof value.estimated === "boolean")
      return { value: value.value, unit: value.unit, baseAmountPerUnit: value.baseAmountPerUnit, estimated: value.estimated };
  } catch { /* Older entries have no recorded input quantity. */ }
  return null;
}
export type Macros = Record<typeof macroKeys[number], number | null>;
const readMacros = (page: Page, names: Record<typeof macroKeys[number], string>): Macros =>
  Object.fromEntries(macroKeys.map(key => [key, numeric(page, names[key])])) as Macros;
export const scaled = (macros: Macros, factor: number): Macros => Object.fromEntries(
  macroKeys.map(key => [key, macros[key] === null ? null : Math.round(macros[key] * factor * 100) / 100]),
) as Macros;
const macroProps = (macros: Macros) => Object.fromEntries(macroKeys.map(key => [macroNames[key], { number: macros[key] }]));

const asText = (value: string) => ({ rich_text: value ? text(value) : [] });

export function foodItem(page: Page) {
  const basis = label(page, "Basis");
  return {
    id: page.id, name: title(page, "Lebensmittel"), brand: rich(page, "Marke"), category: label(page, "Kategorie"),
    unit: basis === "100 g" ? "g" : basis === "100 ml" ? "ml" : null,
    macros: readMacros(page, catalogNames), source: label(page, "Quelle"), notes: rich(page, "Hinweise"),
    favorite: property(page, "Favorit")?.checkbox === true, typical: numeric(page, "Typische Menge"),
    mentions: numeric(page, "Historische Nennungen") ?? 0, amountPerPiece: numeric(page, pieceProperty),
    revision: page.last_edited_time,
  };
}
export function entryItem(page: Page) {
  const stamp = property(page, "Datum")?.date?.start;
  return {
    id: page.id, name: title(page, "Eintrag"), foodId: related(page, "Lebensmittel"),
    day: dayFor(page), quantity: numeric(page, "Menge"), unit: label(page, "Einheit"),
    macros: readMacros(page, macroNames), quantityStatus: label(page, "Mengenstatus"),
    source: label(page, "Quelle"), notes: rich(page, "Notiz"), revision: page.last_edited_time,
    createdAt: page.created_time, loggedQuantity: loggedQuantity(page), consumedAt: stamp?.includes("T") ? stamp : null, bookingId: rich(page, requestProperty),
  };
}
export function foodProperties(input: Json) {
  const unit = input.unit;
  if (unit !== "g" && unit !== "ml") throw new HttpError(400, "Choose grams or milliliters.");
  const source = str(input.source, 40, true);
  if (!["Etikett", "Standardwert", "Schätzung"].includes(source)) throw new HttpError(400, "Choose the source of the estimates.");
  const macros = object(input.macros);
  return {
    "Lebensmittel": { title: text(str(input.name, 150, true)) }, "Marke": asText(str(input.brand, 100)),
    "Kategorie": select(str(input.category, 80)), "Basis": select("100 " + unit),
    "Quelle": select(source), "Hinweise": asText(str(input.notes, 800)), "Favorit": { checkbox: input.favorite === true },
    "Typische Menge": { number: input.typical === null ? null : amount(input.typical, 100_000, 0.01) },
    ...Object.fromEntries(macroKeys.map(key => [catalogNames[key], number(amount(macros[key], key === "kcal" ? 1000 : 100))])),
  };
}

export async function range(notion: Notion, source: string, start: string, end: string) {
  const pages = await notion.query(source, { and: [
    dateFilter("on_or_after", shift(start, -1)), dateFilter("on_or_before", shift(end, 1)),
  ] });
  return pages.filter(page => dayFor(page) >= start && dayFor(page) <= end);
}
const uniqueDay = (pages: Page[]) => {
  if (pages.length > 1) throw new HttpError(409, "Notion has more than one daily-log record for this date. Keep one before adding food.");
  return pages[0];
};

export function dailyPage(notion: Notion, source: string, day: string) {
  const key = "daily:" + source + ":" + day;
  return serialize(key, () => createOnce(key,
    async () => uniqueDay(await range(notion, source, day, day)),
    () => notion.create(source, { Tag: { title: text(day) }, Datum: { date: { start: day } },
      Quelle: select("Manuell"), "Vollständigkeit": select("Vollständig") }),
  ));
}

export async function setDayComplete(notion: Notion, sources: Sources, day: string, complete: boolean) {
  if (!(await range(notion, sources.entries, day, day)).length)
    throw new HttpError(422, "Log food before changing the completion status.");
  const log = await dailyPage(notion, sources.daily, day);
  const status = complete ? "Vollständig" : "Unvollständig";
  if (label(log, "Vollständigkeit") !== status)
    await notion.patch(log.id, { properties: { "Vollständigkeit": select(status) } });
}

export async function ensureNutritionProperty(notion: Notion, source: string, name: string, type: "rich_text" | "number") {
  return serialize("nutrition-property:" + source + ":" + name, async () => {
    const property = (await notion.source(source)).properties[name];
    if (!property) await notion.request("/data_sources/" + source, "PATCH", { properties: { [name]: { [type]: {} } } });
    else if (property.type !== type) throw new HttpError(422, "Check the configured nutrition field “" + name + "”.");
  });
}

export function entryTime(day: string, value: unknown) {
  if (value === undefined || value === null) return day;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || dayOf(value) !== day)
    throw new HttpError(400, "consumedAt must include a timezone and fall on the specified day in Europe/Vienna.");
  return new Date(value).toISOString();
}

type PersistEntry = (create: () => Promise<Page>) => Promise<Page>;
interface EntryContext {
  food?: ReturnType<typeof foodItem>;
  daily?: Page | Promise<Page>;
  persist?: PersistEntry;
  loggedQuantity?: LoggedQuantity;
}
export async function createEntry(notion: Notion, sources: Sources, input: Json, context: EntryContext = {}) {
  const booking = uuid(input.bookingId), foodId = uuid(input.foodId), day = validDay(input.day);
  const quantity = amount(input.quantity, 100_000, 0.01);
  const stamp = entryTime(day, input.consumedAt);
  const notes = input.notes === undefined ? "" : str(input.notes, 800);
  const estimated = input.estimated === true;
  return serialize("entry:" + sources.entries + ":" + booking, async () => {
    const create = async () => {
      const food = context.food ?? foodItem(await scopedPage(notion, sources.catalog, foodId));
      if (!food.unit || macroKeys.some(key => food.macros[key] === null))
        throw new HttpError(422, "This food needs a measurement basis and all four nutrition values before it can be logged.");
      const daily = await (context.daily ?? dailyPage(notion, sources.daily, day));
      return notion.create(sources.entries, {
        "Eintrag": { title: text(food.name) }, "Datum": { date: { start: stamp } },
        "Lebensmittel": relation(foodId), "Tageslog": relation(daily.id),
        "Menge": number(quantity), "Einheit": select(food.unit), "Mengenstatus": select(estimated ? "Geschätzt" : "Genau"),
        "Quelle": select(food.source === "Schätzung" ? "Schätzung" : "Manuell"), "Notiz": asText(notes),
        [requestProperty]: asText(booking),
        ...(context.loggedQuantity && { [loggedQuantityProperty]: asText(JSON.stringify(context.loggedQuantity)) }),
        ...macroProps(scaled(food.macros, quantity / 100)),
      });
    };
    const persist = context.persist ?? (async (write: () => Promise<Page>) => {
      await ensureNutritionProperty(notion, sources.entries, requestProperty, "rich_text");
      return createOnce("booking:" + sources.entries + ":" + booking,
        async () => (await notion.query(sources.entries, { property: requestProperty, rich_text: { equals: booking } }))[0], write);
    });
    const entry = entryItem(await persist(create));
    if (entry.foodId !== foodId || entry.day !== day || entry.quantity !== quantity)
      throw new HttpError(409, "This booking was already saved with different details. Refresh the day.");
    return entry;
  });
}

export async function editEntry(notion: Notion, sources: Sources, id: string, input: Json, recorded?: LoggedQuantity) {
  const entry = entryItem(await scopedPage(notion, sources.entries, id));
  const foodId = input.foodId === undefined ? entry.foodId : uuid(input.foodId);
  const replacement = foodId !== entry.foodId;
  const day = input.day === undefined ? entry.day : validDay(input.day);
  const move = day !== entry.day;
  const basisChanged = input.unit !== undefined && input.unit !== entry.unit;
  const stamp = input.consumedAt === undefined
    ? (move ? day : entry.consumedAt ?? entry.day) : entryTime(day, input.consumedAt);
  const notes = input.notes === undefined ? entry.notes : str(input.notes, 800);
  const quantity = input.quantity === undefined ? entry.quantity :
    input.quantity === null ? null : amount(input.quantity, 100_000, 0.01);
  const status = input.estimated === undefined
    ? (quantity !== entry.quantity ? "Genau" : entry.quantityStatus)
    : input.estimated === true ? "Geschätzt" : "Genau";
  const timestampChanged = stamp !== (entry.consumedAt ?? entry.day) &&
    (!stamp.includes("T") || !entry.consumedAt || Date.parse(stamp) !== Date.parse(entry.consumedAt));
  const quantityChanged = replacement || basisChanged || quantity !== entry.quantity;
  const measured = recorded ?? (quantityChanged ? null : entry.loggedQuantity);
  const recordedChanged = JSON.stringify(measured) !== JSON.stringify(entry.loggedQuantity);
  const changed = recordedChanged || notes !== entry.notes || quantity !== entry.quantity || replacement || basisChanged || move || timestampChanged ||
    status !== entry.quantityStatus;
  if (entry.revision !== input.revision) {
    if (input.replay === true && !changed) return entry;
    throw new HttpError(409, "This entry changed in Notion. Refresh and try again.");
  }
  if (!changed) return entry;
  const properties: Json = { Notiz: asText(notes), Mengenstatus: select(status) };
  if (move || timestampChanged) properties.Datum = { date: { start: stamp } };
  if (move) properties.Tageslog = relation((await dailyPage(notion, sources.daily, day)).id);
  if (recordedChanged) properties[loggedQuantityProperty] = asText(measured ? JSON.stringify(measured) : "");
  if (quantityChanged) {
    if (quantity === null) throw new HttpError(422, "Enter a quantity.");
    let values: Macros;
    if (!replacement && !basisChanged && entry.quantity && entry.quantity > 0 && macroKeys.every(key => entry.macros[key] !== null))
      values = scaled(entry.macros, quantity / entry.quantity);
    else {
      const food = foodId ? foodItem(await scopedPage(notion, sources.catalog, foodId)) : null;
      if (!food || !food.unit || (input.unit !== undefined ? input.unit !== food.unit : !replacement && entry.unit !== food.unit) || macroKeys.some(key => food.macros[key] === null))
        throw new HttpError(422, "This food lacks a supported measurement basis or nutrition values.");
      values = scaled(food.macros, quantity / 100);
      if (basisChanged) properties.Einheit = select(food.unit);
      if (replacement) Object.assign(properties, {
        Lebensmittel: relation(food.id), Eintrag: { title: text(food.name) }, Einheit: select(food.unit),
        Quelle: select(food.source === "Schätzung" ? "Schätzung" : "Manuell"),
      });
    }
    Object.assign(properties, { Menge: number(quantity), ...macroProps(values) });
  }
  return entryItem(await notion.patch(id, { properties }));
}

export const nutritionDayComplete = (status: string) => status === "Vollständig" || status === "Wahrscheinlich vollständig";

export function summarize(day: string, entries: ReturnType<typeof entryItem>[], log?: Page) {
  const totals = Object.fromEntries(macroKeys.map(key => {
    const values = entries.flatMap(entry => entry.macros[key] === null ? [] : [entry.macros[key]]);
    return [key, values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100 : null];
  })) as Macros;
  const storedCompleteness = log ? label(log, "Vollständigkeit") : "";
  // Legacy "Teilweise" was also the automatic default, so it cannot identify an explicit exclusion.
  const completeness = entries.length && (!storedCompleteness || storedCompleteness === "Teilweise")
    ? "Vollständig" : storedCompleteness;
  const confidence = log ? label(log, "Sicherheit") : "";
  const partial = entries.length > 0 && (
    !nutritionDayComplete(completeness) ||
    entries.some(entry => entry.quantityStatus !== "Genau" || entry.source === "Schätzung" || macroKeys.some(key => entry.macros[key] === null))
  );
  return { day, count: entries.length, totals, completeness, confidence, partial };
}

export const defaultGoals = { kcal: 3250, protein: 180, fat: 100 };
export function goalsWithCarbs(goals: typeof defaultGoals) {
  return { ...goals, carbs: Math.round((goals.kcal - 4 * goals.protein - 9 * goals.fat) / 4) };
}
db.exec(`CREATE TABLE IF NOT EXISTS nutrition_target_history (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  effective_day TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  targets TEXT NOT NULL,
  PRIMARY KEY (user_id,source,changed_at)
)`);

export function targetHistory(user: string, source: string | null) {
  if (!source) return [];
  return db.prepare<[string, string], { effective_day: string; changed_at: string; targets: string }>(
    "SELECT effective_day,changed_at,targets FROM nutrition_target_history WHERE user_id=? AND source=? ORDER BY changed_at",
  ).all(user, source).map(row => ({ effectiveDay: row.effective_day, changedAt: row.changed_at,
    targets: JSON.parse(row.targets) as ReturnType<typeof goalsWithCarbs> }));
}
const goalsTitle = "Ernährungsziele";
const goalsRow = "Tagesziele";
async function getGoalPage(notion: Notion, source: string) {
  const rows = await notion.query(source, { property: "Ziel", title: { equals: goalsRow } });
  if (rows.length > 1) throw new HttpError(409, "Your Notion goals source has multiple Tagesziele rows.");
  return rows[0];
}
export async function readGoals(notion: Notion, source?: string | null) {
  const page = source ? await getGoalPage(notion, source) : undefined;
  if (!page) return goalsWithCarbs(defaultGoals);
  const kcal = numeric(page, "Kalorien"), protein = numeric(page, "Protein"), fat = numeric(page, "Fett");
  if (kcal === null || protein === null || fat === null || kcal <= 0 || protein < 0 || fat < 0 || 4 * protein + 9 * fat > kcal)
    throw new HttpError(422, "Check the calorie, protein and fat targets in Notion.");
  return goalsWithCarbs({ kcal, protein, fat });
}
export async function setGoals(notion: Notion, userId: string, settings: Sources, input: Json, onlyIfMissing = false) {
  const goal = { kcal: amount(input.kcal, 20_000, 1), protein: amount(input.protein, 1000), fat: amount(input.fat, 1000) };
  if (goal.protein * 4 + goal.fat * 9 > goal.kcal)
    throw new HttpError(422, "Calories must cover the protein and fat targets before carbs can be calculated.");
  const parent = settings.goals ? null : (await notion.source(settings.daily)).parent.database_id;
  if (!settings.goals && !parent) throw new HttpError(422, "The daily-log data source needs a parent Notion database.");
  const source = settings.goals ?? await serialize("goals-source:" + parent, async () => {
    const key = "goals-source:" + parent;
    const result = await createOnce(key, async () => {
      const database = await notion.request<{ data_sources: Array<{ id: string; name: string }> }>("/databases/" + parent);
      return database.data_sources.find(item => item.name === goalsTitle);
    }, () => notion.request<{ id: string; name: string }>("/data_sources", "POST", {
      parent: { type: "database_id", database_id: parent }, title: text(goalsTitle),
      properties: Object.fromEntries(Object.entries(goalFields).map(([name, type]) => [name, { [type]: type === "number" ? { format: "number" } : {} }])),
    }));
    saveSources(userId, { ...settings, goals: result.id });
    return result.id;
  });

  const result = await serialize("goals-row:" + source, async () => {
    const properties = { Ziel: { title: text(goalsRow) }, Kalorien: number(goal.kcal), Protein: number(goal.protein), Fett: number(goal.fat) };
    const existing = await getGoalPage(notion, source);
    if (existing && onlyIfMissing) return readGoals(notion, source);
    if (existing) await notion.patch(existing.id, { properties });
    else {
      const row = await createOnce("goals-row:" + source, () => getGoalPage(notion, source), () => notion.create(source, properties));
      if (onlyIfMissing) return readGoals(notion, source);
      if (numeric(row, "Kalorien") !== goal.kcal || numeric(row, "Protein") !== goal.protein || numeric(row, "Fett") !== goal.fat)
        await notion.patch(row.id, { properties });
    }
    return goalsWithCarbs(goal);
  });
  if (!onlyIfMissing) {
    const history = targetHistory(userId, source).at(-1);
    if (!history || JSON.stringify(history.targets) !== JSON.stringify(result))
      db.prepare("INSERT INTO nutrition_target_history VALUES (?,?,?,?,?)")
        .run(userId, source, today(), new Date().toISOString(), JSON.stringify(result));
  }
  return { goals: result, source };
}
