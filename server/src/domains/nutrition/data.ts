import { HttpError } from "../../shared/errors.js";
import { Notion, NotionError, dateFilter, number, plain, relation, select, text, uuid, type Page, type Json } from "../integrations/notion/client.js";
import { goalFields, requestProperty, saveSources, type Sources } from "./settings.js";

const vienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" });
export const today = () => vienna.format(new Date());
export function dayOf(value?: string): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? vienna.format(date) : "";
}
export function validDay(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new HttpError(400, "Choose a date.");
  const date = new Date(value + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new HttpError(400, "Choose a valid date.");
  return value;
}
export function shift(day: string, delta: number): string {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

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
const macroKeys = ["kcal", "protein", "carbs", "fat"] as const;
export type Macros = Record<typeof macroKeys[number], number | null>;
const readMacros = (page: Page, names: Record<typeof macroKeys[number], string>): Macros =>
  Object.fromEntries(macroKeys.map(key => [key, numeric(page, names[key])])) as Macros;
export const scaled = (macros: Macros, factor: number): Macros => Object.fromEntries(
  macroKeys.map(key => [key, macros[key] === null ? null : Math.round(macros[key] * factor * 100) / 100]),
) as Macros;
const macroProps = (macros: Macros) => Object.fromEntries(macroKeys.map(key => [macroNames[key], { number: macros[key] }]));

export function object(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Invalid nutrition request.");
  return value as Json;
}
export function str(value: unknown, maximum: number, required = false) {
  if (typeof value !== "string" || value.trim().length > maximum || (required && !value.trim()))
    throw new HttpError(400, "Check the required fields and text lengths.");
  return value.trim();
}
export function amount(value: unknown, max: number, min = 0) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw new HttpError(400, "Enter a number between " + min + " and " + max + ".");
  return value;
}
const asText = (value: string) => ({ rich_text: value ? text(value) : [] });

export function foodItem(page: Page) {
  const basis = label(page, "Basis");
  return {
    id: page.id, name: title(page, "Lebensmittel"), brand: rich(page, "Marke"), category: label(page, "Kategorie"),
    unit: basis === "100 g" ? "g" : basis === "100 ml" ? "ml" : null,
    macros: readMacros(page, catalogNames), source: label(page, "Quelle"), notes: rich(page, "Hinweise"),
    favorite: property(page, "Favorit")?.checkbox === true, typical: numeric(page, "Typische Menge"),
    mentions: numeric(page, "Historische Nennungen") ?? 0,
  };
}
export function entryItem(page: Page) {
  return {
    id: page.id, name: title(page, "Eintrag"), foodId: related(page, "Lebensmittel"),
    day: dayFor(page), quantity: numeric(page, "Menge"), unit: label(page, "Einheit"),
    macros: readMacros(page, macroNames), quantityStatus: label(page, "Mengenstatus"),
    source: label(page, "Quelle"), notes: rich(page, "Notiz"), revision: page.last_edited_time,
    createdAt: page.created_time, bookingId: rich(page, requestProperty),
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

export async function scopedPage(notion: Notion, source: string, id: string) {
  let page: Page;
  try { page = await notion.page(id); }
  catch (error) {
    if (error instanceof NotionError && error.upstreamStatus === 404) throw new HttpError(404, "This record was not found.");
    throw error;
  }
  if (page.in_trash || page.is_archived || page.parent.type !== "data_source_id" ||
      !page.parent.data_source_id || uuid(page.parent.data_source_id) !== source)
    throw new HttpError(404, "This record was not found in the configured data source.");
  return page;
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

const writeQueue = new Map<string, Promise<unknown>>();
export async function serialize<T>(key: string, action: () => Promise<T>): Promise<T> {
  const next = (writeQueue.get(key) ?? Promise.resolve()).catch(() => {}).then(action);
  writeQueue.set(key, next);
  try { return await next; }
  finally { if (writeQueue.get(key) === next) writeQueue.delete(key); }
}
const uncertainCreates = new Map<string, number>();
export async function createOnce<T>(key: string, find: () => Promise<T | undefined>, create: () => Promise<T>) {
  const prior = await find();
  if (prior) {
    uncertainCreates.delete(key);
    return prior;
  }
  const cutoff = Date.now() - 24 * 60 * 60_000;
  for (const [id, time] of uncertainCreates) if (time < cutoff) uncertainCreates.delete(id);
  if (uncertainCreates.has(key))
    throw new HttpError(503, "The previous write is still unconfirmed. Check Notion or retry this same action shortly.");
  try { return await create(); }
  catch (error) {
    if (!(error instanceof NotionError) || !error.uncertain) throw error;
    uncertainCreates.set(key, Date.now());
    const written = await find().catch(() => undefined);
    if (written) {
      uncertainCreates.delete(key);
      return written;
    }
    throw new HttpError(503, "Notion did not confirm the write. Retry this same action to check whether it was saved.");
  }
}
function dailyPage(notion: Notion, source: string, day: string) {
  const key = "daily:" + source + ":" + day;
  return serialize(key, () => createOnce(key,
    async () => uniqueDay(await range(notion, source, day, day)),
    () => notion.create(source, { Tag: { title: text(day) }, Datum: { date: { start: day } },
      Quelle: select("Manuell"), "Vollständigkeit": select("Teilweise") }),
  ));
}

export async function setDayComplete(notion: Notion, sources: Sources, day: string, complete: boolean) {
  if (!(await range(notion, sources.entries, day, day)).length)
    throw new HttpError(422, "Log food before changing the completion status.");
  const log = await dailyPage(notion, sources.daily, day);
  const status = complete ? "Vollständig" : "Teilweise";
  if (label(log, "Vollständigkeit") !== status)
    await notion.patch(log.id, { properties: { "Vollständigkeit": select(status) } });
}

export async function createEntry(notion: Notion, sources: Sources, input: Json) {
  const booking = uuid(input.bookingId), foodId = uuid(input.foodId), day = validDay(input.day);
  const quantity = amount(input.quantity, 100_000, 0.01);
  return serialize("entry:" + sources.entries + ":" + booking, async () => {
    await serialize("marker:" + sources.entries, async () => {
      const schema = await notion.source(sources.entries);
      const property = schema.properties[requestProperty];
      if (!property) await notion.request("/data_sources/" + sources.entries, "PATCH", {
        properties: { [requestProperty]: { rich_text: {} } },
      });
      else if (property.type !== "rich_text") throw new HttpError(422, "The booking ID property must be a Notion text property.");
    });
    const key = "booking:" + sources.entries + ":" + booking;
    const created = await createOnce(key,
      async () => (await notion.query(sources.entries, { property: requestProperty, rich_text: { equals: booking } }))[0],
      async () => {
        const food = foodItem(await scopedPage(notion, sources.catalog, foodId));
        if (!food.unit || macroKeys.some(key => food.macros[key] === null))
          throw new HttpError(422, "This food needs a measurement basis and all four nutrition values before it can be logged.");
        const daily = await dailyPage(notion, sources.daily, day);
        return notion.create(sources.entries, {
          "Eintrag": { title: text(food.name) }, "Datum": { date: { start: day } },
          "Lebensmittel": relation(foodId), "Tageslog": relation(daily.id),
          "Menge": number(quantity), "Einheit": select(food.unit), "Mengenstatus": select("Genau"),
          "Quelle": select("Manuell"), [requestProperty]: asText(booking), ...macroProps(scaled(food.macros, quantity / 100)),
        });
      });
    const entry = entryItem(created);
    if (entry.foodId !== foodId || entry.day !== day || entry.quantity !== quantity)
      throw new HttpError(409, "This booking was already saved with different details. Refresh the day.");
    return entry;
  });
}
export async function editEntry(notion: Notion, sources: Sources, id: string, input: Json) {
  const entry = entryItem(await scopedPage(notion, sources.entries, id));
  if (entry.revision !== input.revision) throw new HttpError(409, "This entry changed in Notion. Refresh and try again.");
  const notes = str(input.notes, 800);
  const quantity = input.quantity === null ? null : amount(input.quantity, 100_000, 0.01);
  const properties: Json = { Notiz: asText(notes) };
  if (quantity !== entry.quantity) {
    if (quantity === null) throw new HttpError(422, "Enter a quantity.");
    let values: Macros;
    if (entry.quantity && entry.quantity > 0 && macroKeys.every(key => entry.macros[key] !== null))
      values = scaled(entry.macros, quantity / entry.quantity);
    else {
      const food = entry.foodId ? foodItem(await scopedPage(notion, sources.catalog, entry.foodId)) : null;
      if (!food || !food.unit || entry.unit !== food.unit || macroKeys.some(key => food.macros[key] === null) ||
          macroKeys.some(key => entry.macros[key] !== null))
        throw new HttpError(422, "This entry lacks nutrition values for a reliable quantity change. Its note can still be edited.");
      values = scaled(food.macros, quantity / 100);
    }
    Object.assign(properties, { Menge: number(quantity), Mengenstatus: select("Genau"), ...macroProps(values) });
  }
  return entryItem(await notion.patch(id, { properties }));
}

export function summarize(day: string, entries: ReturnType<typeof entryItem>[], log?: Page) {
  const totals = Object.fromEntries(macroKeys.map(key => {
    const values = entries.flatMap(entry => entry.macros[key] === null ? [] : [entry.macros[key]]);
    return [key, values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100 : null];
  })) as Macros;
  const completeness = log ? label(log, "Vollständigkeit") : "";
  const confidence = log ? label(log, "Sicherheit") : "";
  const partial = entries.length > 0 && (
    !["Vollständig", "Wahrscheinlich vollständig"].includes(completeness) ||
    entries.some(entry => entry.quantityStatus !== "Genau" || macroKeys.some(key => entry.macros[key] === null))
  );
  return { day, count: entries.length, totals, completeness, confidence, partial };
}

export const defaultGoals = { kcal: 3250, protein: 180, fat: 100 };
export function goalsWithCarbs(goals: typeof defaultGoals) {
  return { ...goals, carbs: Math.round((goals.kcal - 4 * goals.protein - 9 * goals.fat) / 4) };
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
  return { goals: result, source };
}
