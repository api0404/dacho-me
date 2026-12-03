import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { dayOf, scopedPage, today, validDay } from "../../shared/notion-data.js";
import { recordsChanged } from "../../shared/record-events.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { Notion, uuid, type Json } from "../integrations/notion/client.js";
import { bookNutritionPage } from "./bookings.js";
import { changeNutrition, nutritionContext } from "./context.js";
import { createEntry, dailyPage, editEntry, ensureNutritionProperty, entryItem, entryTime, foodItem, foodProperties,
  loggedQuantityProperty, pieceProperty, quantityUnits, setDayComplete } from "./data.js";
import { findNutritionFoods, readNutrition } from "./queries.js";
import { deleteEntry, unlinkPreviousDailyLogs } from "./relations.js";
import { requestProperty, type Sources } from "./settings.js";

const id = z.uuid().describe("ID returned by this service.");
const requestId = z.uuid().describe("Client-generated UUID for this item. Reuse it with unchanged inputs on retry.");
const day = z.iso.date().describe("Calendar date in Europe/Vienna (YYYY-MM-DD).");
const consumedAt = z.iso.datetime({ offset: true }).describe("Actual consumption time in ISO 8601 with timezone; omit when unknown.");
const notes = z.string().trim().max(800);
const positive = z.number().min(0.01).max(100_000);
const macros = z.object({
  kcal: z.number().min(0).max(1000), protein: z.number().min(0).max(100),
  carbs: z.number().min(0).max(100), fat: z.number().min(0).max(100),
}).describe("Values per 100 g or 100 ml, based on the profile unit.");
const profile = z.object({
  name: z.string().trim().min(1).max(150), brand: z.string().trim().max(100).default(""),
  category: z.string().trim().max(80).default(""), unit: z.enum(["g", "ml"]), macros,
  source: z.enum(["label", "reference", "estimate"]).describe("Use estimate for assistant-estimated nutrition."),
  notes: notes.default("").describe("Source details or assumptions, such as ingredients and preparation."),
  typical: positive.nullable().optional().describe("Typical amount in the profile unit."),
  amountPerPiece: positive.nullable().optional().describe("Known g or ml per piece, in the profile unit. Omit if unknown."),
});
const quantity = z.object({
  value: positive, unit: z.enum(quantityUnits),
  baseAmountPerUnit: positive.optional().describe("For pieces or servings, g or ml per item in the profile unit. Omit for a stored conversion."),
  estimated: z.boolean().optional().describe("Set true when the amount or conversion is estimated."),
});
const logItem = z.object({
  requestId, foodId: id.optional(), newFood: profile.optional(), quantity, day: day.optional(),
  consumedAt: consumedAt.optional(), notes: notes.optional(),
}).refine(item => Boolean(item.foodId) !== Boolean(item.newFood), "Supply exactly one of foodId or newFood.");
const update = z.object({
  action: z.literal("update"), entryId: id, revision: z.string().min(1).max(100),
  foodId: id.optional(), quantity: quantity.optional(), day: day.optional(),
  consumedAt: consumedAt.nullable().optional(), notes: notes.optional(),
});
const correction = z.discriminatedUnion("action", [
  update,
  z.object({ action: z.literal("delete"), entryId: id, revision: z.string().min(1).max(100) }),
]);

type Food = ReturnType<typeof foodItem>;
type Profile = z.infer<typeof profile>;
type NutritionScope = "nutrition:read" | "nutrition:write";
type Run = (scope: NutritionScope, operation: () => Promise<Record<string, unknown>>) => Promise<CallToolResult>;

const sourceNames = { label: "Etikett", reference: "Standardwert", estimate: "Schätzung" };
function profileFields(input: Profile) {
  return foodProperties({ ...input, source: sourceNames[input.source], typical: input.typical ?? null });
}

function baseQuantity(food: Pick<Food, "unit"> & { amountPerPiece?: number | null }, input: z.infer<typeof quantity>) {
  if (!food.unit) throw new HttpError(422, "Choose a food with a gram or milliliter basis.");
  let factor: number;
  if (input.unit === "piece" || input.unit === "serving") {
    const conversion = input.baseAmountPerUnit ?? (input.unit === "piece" ? food.amountPerPiece : null);
    if (!conversion || conversion <= 0)
      throw new HttpError(422, "Supply the grams or milliliters per item, or log the estimated total in the food’s base unit.");
    factor = conversion;
  } else {
    const expected = input.unit === "g" || input.unit === "kg" ? "g" : "ml";
    if (expected !== food.unit || input.baseAmountPerUnit !== undefined)
      throw new HttpError(422, "Use a unit compatible with the food profile. Convert between mass and volume only when you have a conversion.");
    factor = input.unit === "kg" || input.unit === "l" ? 1000 : 1;
  }
  return {
    value: Math.round(input.value * factor * 1_000_000) / 1_000_000,
    recorded: { value: input.value, unit: input.unit, baseAmountPerUnit: factor, estimated: input.estimated ?? false },
  };
}

function dateFor(explicit: string | undefined, stamp: string | null | undefined, fallback = today()) {
  const result = validDay(explicit ?? (stamp ? dayOf(stamp) : fallback));
  entryTime(result, stamp);
  return result;
}

const metadata = (scope: NutritionScope) => ({ securitySchemes: [{ type: "oauth2", scopes: [scope] }] });
const readHints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writeHints = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const entryResult = ({ bookingId: _booking, ...entry }: ReturnType<typeof entryItem>) => entry;

function commands(notion: Notion, sources: Sources, userId: string) {
  const initialized = new Map<string, Promise<void>>();
  const foods = new Map<string, Promise<Food>>();
  const days = new Map<string, Promise<Awaited<ReturnType<typeof dailyPage>>>>();
  const property = (source: string, name: string, type: "rich_text" | "number") => {
    const key = source + ":" + name;
    let result = initialized.get(key);
    if (!result) {
      result = ensureNutritionProperty(notion, source, name, type).catch(error => {
        initialized.delete(key);
        throw error;
      });
      initialized.set(key, result);
    }
    return result;
  };
  const lookup = (foodId: string) => {
    let result = foods.get(foodId);
    if (!result) {
      result = scopedPage(notion, sources.catalog, foodId).then(foodItem).catch(error => {
        foods.delete(foodId);
        throw error;
      });
      foods.set(foodId, result);
    }
    return result;
  };
  const logFor = (day: string) => {
    let result = days.get(day);
    if (!result) {
      result = dailyPage(notion, sources.daily, day).catch(error => { days.delete(day); throw error; });
      days.set(day, result);
    }
    return result;
  };
  async function profileProperties(input: Profile): Promise<Json> {
    const values: Json = profileFields(input);
    if (input.amountPerPiece !== undefined) {
      await property(sources.catalog, pieceProperty, "number");
      values[pieceProperty] = { number: input.amountPerPiece };
    }
    return values;
  }
  return {
    lookup, property, logFor, profileProperties,
    async createFood(key: string, input: Profile, intent: object = input) {
      const fields = await profileProperties(input);
      await property(sources.catalog, requestProperty, "rich_text");
      const page = await bookNutritionPage(notion, userId, sources.catalog, key, intent,
        () => notion.create(sources.catalog, { ...fields, [requestProperty]: { rich_text: [{ text: { content: key } }] } }));
      return foodItem(page);
    },
  };
}

function itemError(error: unknown) {
  if (!(error instanceof HttpError)) throw error;
  return { ok: false as const, error: error.message, status: error.status };
}

export function registerNutritionTools(server: McpServer, userId: string, run: Run) {
  const read = (action: (context: ReturnType<typeof nutritionContext>) => Promise<Record<string, unknown>>) =>
    run("nutrition:read", () => action(nutritionContext(userId)));
  const write = (action: (context: ReturnType<typeof nutritionContext>) => Promise<Record<string, unknown>>) =>
    run("nutrition:write", () => withAccountWrite(userId, () => changeNutrition(userId, async () => {
      try { return await action(nutritionContext(userId)); }
      finally { recordsChanged(userId); }
    })));

  server.registerTool("search_nutrition_foods", {
    title: "Search foods and consumption history",
    description: "Search the catalog for several foods in one call or retrieve known food IDs. Results include per-100 g/ml values, source, typical amount, known piece conversion, and recent logged use. Search by product name, brand, or category; try catalog-language spellings for translated names. An empty query lists popular foods.",
    inputSchema: { queries: z.array(z.string().trim().max(120)).max(8).default([]), foodIds: z.array(id).max(20).default([]),
      limitPerQuery: z.number().int().min(1).max(15).default(5) },
    annotations: readHints, _meta: metadata("nutrition:read"),
  }, ({ queries, foodIds, limitPerQuery }) => read(({ notion, sources }) =>
    findNutritionFoods(notion, sources, queries.length || foodIds.length ? queries : [""], foodIds.map(uuid), limitPerQuery)));

  server.registerTool("get_nutrition", {
    title: "Get nutrition overview or history",
    description: "By default returns today’s totals, daily targets, signed remaining amounts, logged entries, day status and frequent foods from the last 30 days. Frequent use does not indicate pantry availability. Supply an inclusive date range for history, per-macro averages of tracked and completed days, and top protein contributors. Null means missing data. Include entries for corrections or their original logged units and amounts; use nextEntryOffset to page.",
    inputSchema: { start: day.optional(), end: day.optional(), includeEntries: z.boolean().optional(), includeFrequent: z.boolean().optional(),
      entryLimit: z.number().int().min(1).max(150).default(75), entryOffset: z.number().int().min(0).max(100_000).default(0) },
    annotations: readHints, _meta: metadata("nutrition:read"),
  }, input => read(({ notion, sources }) => {
    const start = input.start ?? input.end ?? today(), end = input.end ?? (input.start ? today() : start);
    return readNutrition(notion, sources, start, end, { ...input, includeEntries: input.includeEntries ?? start === end,
      includeFrequent: input.includeFrequent ?? start === end });
  }));

  server.registerTool("log_nutrition", {
    title: "Log foods in a batch",
    description: "Log up to eight foods. Use a catalog food ID or explicitly create a new profile for an unknown food or estimated meal. Existing profiles are never edited here. Each item reports its own outcome; retry failed items with the original request IDs and unchanged details. A created profile may be returned even if logging fails.",
    inputSchema: { day: day.optional().describe("Default date for the batch; otherwise a supplied consumption time or today."), items: z.array(logItem).min(1).max(8) },
    annotations: writeHints, _meta: metadata("nutrition:write"),
  }, input => write(async ({ notion, sources }) => {
    const svc = commands(notion, sources, userId);
    const ids = input.items.map(item => uuid(item.requestId));
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "Use a distinct request ID for each item in the batch.");
    const results = [];
    for (const [index, item] of input.items.entries()) {
      const key = ids[index];
      let food: Food | undefined;
      try {
        const date = dateFor(item.day ?? input.day, item.consumedAt);
        // Keep relative defaults stable during retries: use the same explicit day when retrying after midnight.
        const intent = { ...item, day: date };
        const measurement = item.newFood ?? (food = await svc.lookup(uuid(item.foodId)));
        const { value, recorded } = baseQuantity(measurement, item.quantity);
        if (value < 0.01 || value > 100_000) throw new HttpError(400, "The converted quantity must be between 0.01 and 100000.");
        if (item.newFood) food = await svc.createFood(key, item.newFood, intent);
        await svc.property(sources.entries, requestProperty, "rich_text");
        await svc.property(sources.entries, loggedQuantityProperty, "rich_text");
        const selectedFood = food!;
        const entry = await createEntry(notion, sources, {
          bookingId: key, foodId: selectedFood.id, day: date, consumedAt: item.consumedAt,
          quantity: value, estimated: item.quantity.estimated, notes: item.notes,
        }, { food: selectedFood, loggedQuantity: recorded, get daily() { return svc.logFor(date); },
          persist: create => bookNutritionPage(notion, userId, sources.entries, key, intent, create) });
        results.push({ index, requestId: key, ok: true, entry: entryResult(entry) });
      } catch (error) {
        results.push({ index, requestId: key, ...(food && { foodId: food.id }), ...itemError(error) });
      }
    }
    return { results };
  }));

  server.registerTool("save_nutrition_food", {
    title: "Create or edit a food profile",
    description: "Create a standalone food profile using requestId, or deliberately update a profile by ID and revision. Supply the entire profile when editing; historical entries retain the nutrition already recorded. Omit optional piece conversion on edit to keep it, or pass null to clear it. Use log_nutrition when creating and consuming together.",
    inputSchema: {
      change: z.discriminatedUnion("action", [
        z.object({ action: z.literal("create"), requestId, profile }),
        z.object({ action: z.literal("update"), foodId: id, revision: z.string().min(1).max(100), profile }),
      ]),
    },
    annotations: { ...writeHints, destructiveHint: true }, _meta: metadata("nutrition:write"),
  }, ({ change }) => write(async ({ notion, sources }) => {
    const svc = commands(notion, sources, userId);
    if (change.action === "create") return { food: await svc.createFood(uuid(change.requestId), change.profile) };
    const foodId = uuid(change.foodId);
    const current = await scopedPage(notion, sources.catalog, foodId);
    if (current.last_edited_time !== change.revision) throw new HttpError(409, "The profile changed. Search again to get the latest revision.");
    const properties = await svc.profileProperties(change.profile);
    const previous = foodItem(current);
    delete properties.Favorit;
    if (change.profile.typical === undefined && change.profile.unit === previous.unit) delete properties["Typische Menge"];
    if (change.profile.unit !== previous.unit && change.profile.amountPerPiece === undefined && previous.amountPerPiece !== null)
      properties[pieceProperty] = { number: null };
    return { food: foodItem(await notion.patch(foodId, { properties })) };
  }));

  server.registerTool("correct_nutrition_entries", {
    title: "Correct or delete logged nutrition entries",
    description: "Batch targeted changes. Read entry IDs and revisions with get_nutrition first. Update just the fields supplied. To replace the food, provide its ID and a quantity; this updates the entry, not either profile. To move an entry by date alone, its old time is cleared; supply the new timestamp to retain an exact time. Delete only the specified entries. Results are per item.",
    inputSchema: { items: z.array(correction).min(1).max(8) },
    annotations: { ...writeHints, destructiveHint: true }, _meta: metadata("nutrition:write"),
  }, ({ items }) => write(async ({ notion, sources }) => {
    const svc = commands(notion, sources, userId);
    const results = [];
    for (const [index, item] of items.entries()) {
      const entryId = uuid(item.entryId);
      try {
        if (item.action === "delete") {
          await deleteEntry(notion, sources, entryId, item.revision);
          results.push({ index, entryId, ok: true, deleted: true });
          continue;
        }
        const current = entryItem(await scopedPage(notion, sources.entries, entryId));
        const foodId = item.foodId ? uuid(item.foodId) : current.foodId;
        if (item.foodId && foodId !== current.foodId && !item.quantity)
          throw new HttpError(400, "Supply a quantity in the replacement food’s unit.");
        if (item.quantity && !foodId) throw new HttpError(422, "Select a food profile before changing the quantity.");
        const date = dateFor(item.day, item.consumedAt, current.day);
        const food = item.quantity && foodId ? await svc.lookup(foodId) : undefined;
        const measurement = food && item.quantity ? baseQuantity(food, item.quantity) : undefined;
        if (measurement) await svc.property(sources.entries, loggedQuantityProperty, "rich_text");
        const entry = await editEntry(notion, sources, entryId, {
          revision: item.revision, foodId: item.foodId, day: date, consumedAt: item.consumedAt, notes: item.notes,
          quantity: measurement?.value, estimated: measurement?.recorded.estimated,
          unit: food?.unit, replay: true,
        }, measurement?.recorded);
        if (date !== current.day || ((item.day || item.consumedAt) && current.revision !== item.revision)) {
          try { await unlinkPreviousDailyLogs(notion, sources, entryId, current.day); }
          catch { throw new HttpError(503, "The entry was saved, but old daily-log links were not confirmed. Retry this same correction."); }
        }
        results.push({ index, entryId, ok: true, entry: entryResult(entry) });
      } catch (error) { results.push({ index, entryId, ...itemError(error) }); }
    }
    return { results };
  }));

  server.registerTool("set_nutrition_day_status", {
    title: "Mark a nutrition day complete or reopen it",
    description: "Set an existing tracked day as complete (include in completed-day averages) or incomplete (reopen). Defaults to today in Europe/Vienna.",
    inputSchema: { day: day.optional(), complete: z.boolean() },
    annotations: { ...writeHints, destructiveHint: true }, _meta: metadata("nutrition:write"),
  }, input => write(async ({ notion, sources }) => {
    const date = validDay(input.day ?? today());
    await setDayComplete(notion, sources, date, input.complete);
    return { day: date, complete: input.complete };
  }));
}
