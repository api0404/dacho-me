import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { dayOf, scopedPage, today, validDay } from "../../shared/notion-data.js";
import { recordsChanged } from "../../shared/record-events.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { failureFields, toolFailure } from "../integrations/tool-contract.js";
import { writeReceipt } from "../integrations/write-receipt.js";
import { Notion, uuid, type Json } from "../integrations/notion/client.js";
import { bookNutritionPage } from "./bookings.js";
import { changeNutrition, nutritionContext } from "./context.js";
import { createEntry, dailyPage, editEntry, ensureNutritionProperty, entryItem, entryTime, foodItem, foodProperties,
  loggedQuantityProperty, pieceProperty, quantityUnits, readGoals, setDayComplete, setGoals } from "./data.js";
import { findNutritionFoods, nutritionDays, readNutrition } from "./queries.js";
import { deleteEntry, unlinkPreviousDailyLogs } from "./relations.js";
import { requestProperty, type Sources } from "./settings.js";

const id = z.uuid().describe("ID returned by this service.");
const requestId = z.uuid().describe("Client-generated UUID for this item. Reuse it with unchanged inputs on retry.");
const day = z.iso.date().describe("Calendar date in Europe/Vienna (YYYY-MM-DD).");
const consumedAt = z.iso.datetime({ offset: true }).describe("Actual consumption time in ISO 8601 with timezone; omit when unknown.");
const notes = z.string().trim().max(800);
const positive = z.number().min(0.01).max(100_000);
const recoveryToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
  .describe("Token from a recovery response. Supply only after the user checks Notion and confirms the reattempt.");
const recovery = z.object({ target: z.enum(["food", "entry"]), token: recoveryToken });
const macros = z.object({
  kcal: z.number().min(0).max(1_000_000), protein: z.number().min(0).max(100_000),
  carbs: z.number().min(0).max(100_000), fat: z.number().min(0).max(100_000),
}).describe("Calories and grams of macronutrients for the supplied reference quantity (default 100 g or ml).");
const profile = z.object({
  referenceQuantity: positive.optional().describe("Quantity in grams or milliliters represented by the submitted macro values."),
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
  consumedAt: consumedAt.optional(), notes: notes.optional(), recovery: recovery.optional(),
}).refine(item => Boolean(item.foodId) !== Boolean(item.newFood), "Supply exactly one of foodId or newFood.")
  .refine(item => item.recovery?.target !== "food" || !!item.newFood, "Food recovery requires the original newFood profile.");
const update = z.object({
  action: z.literal("update"), requestId: requestId.optional(), entryId: id, revision: z.string().min(1).max(100),
  foodId: id.optional(), quantity: quantity.optional(), day: day.optional(),
  consumedAt: consumedAt.nullable().optional(), notes: notes.optional(),
});
const correction = z.discriminatedUnion("action", [
  update,
  z.object({ action: z.literal("delete"), requestId: requestId.optional(), entryId: id, revision: z.string().min(1).max(100) }),
]);

type Food = ReturnType<typeof foodItem>;
type Profile = z.infer<typeof profile>;
type NutritionScope = "nutrition:read" | "nutrition:write";
type Run = (scope: NutritionScope, operation: () => Promise<Record<string, unknown>>) => Promise<CallToolResult>;

const sourceNames = { label: "Etikett", reference: "Standardwert", estimate: "Schätzung" };
function profileFields(input: Profile) {
  const macros = Object.fromEntries(Object.entries(input.macros).map(([key, value]) => [key, value * 100 / (input.referenceQuantity ?? 100)]));
  return foodProperties({ ...input, macros, source: sourceNames[input.source], typical: input.typical ?? null });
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
const macroTotals = z.object({ kcal: z.number().nullable(), protein: z.number().nullable(),
  carbs: z.number().nullable(), fat: z.number().nullable() });
const entryOutput = z.object({
  id: z.string(), name: z.string(), foodId: z.string().nullable(), day, quantity: z.number().nullable(),
  unit: z.string(), macros: macroTotals, quantityStatus: z.string(), source: z.string(), notes: z.string(),
  revision: z.string(), createdAt: z.string(), consumedAt: z.string().nullable(),
  loggedQuantity: z.object({ value: z.number(), unit: z.enum(quantityUnits), baseAmountPerUnit: z.number(), estimated: z.boolean() }).nullable(),
});
const balancesOutput = z.array(z.union([
  z.object({ day, count: z.number().int(), totals: macroTotals, completeness: z.string(), confidence: z.string(),
    partial: z.boolean(), duplicateDay: z.boolean(), remaining: macroTotals.nullable(), targets: macroTotals.nullable(), url: z.string() }),
  z.object({ day, error: z.string() }),
]));
const batchIndex = { index: z.number().int() };
const averageOutput = z.record(z.string(), z.object({ average: z.number().nullable(), days: z.number().int() }));
const foodIdentity = { foodId: z.string().nullable(), name: z.string() };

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
    async createFood(key: string, input: Profile, intent: object = input, token?: string) {
      const fields = await profileProperties(input);
      await property(sources.catalog, requestProperty, "rich_text");
      const page = await bookNutritionPage(notion, userId, sources.catalog, key, intent,
        () => notion.create(sources.catalog, { ...fields, [requestProperty]: { rich_text: [{ text: { content: key } }] } }),
        { target: "food", token });
      return foodItem(page);
    },
  };
}

function itemError(error: unknown) {
  if (!(error instanceof HttpError)) console.error("Nutrition batch item failed", error);
  return { ok: false as const, ...toolFailure(error) };
}

async function balances(notion: Notion, sources: Sources, dates: Set<string>) {
  if (!dates.size) return [];
  const targets = await readGoals(notion, sources.goals).catch(() => null);
  const days = [];
  for (const date of [...dates].sort()) {
    try {
      const [row] = await nutritionDays(notion, sources, date, date);
      const { entries, ...balance } = row;
      const remaining = targets && Object.fromEntries(Object.entries(targets).map(([key, target]) => {
        const value = balance.totals[key as keyof typeof balance.totals];
        return [key, value === null && entries.length ? null : Math.round((target - (value ?? 0)) * 100) / 100];
      }));
      days.push({ ...balance, remaining, targets, url: `https://app.dacho.me/nutrition?date=${date}` });
    } catch { days.push({ day: date, error: "The updated balance could not be read. The item results report the save outcome." }); }
  }
  return days;
}

export function registerNutritionTools(server: McpServer, userId: string, run: Run, permitted: (scope: NutritionScope) => boolean) {
  const read = (action: (context: ReturnType<typeof nutritionContext>) => Promise<Record<string, unknown>>) =>
    run("nutrition:read", () => action(nutritionContext(userId)));
  const write = (action: (context: ReturnType<typeof nutritionContext>) => Promise<Record<string, unknown>>) =>
    run("nutrition:write", () => withAccountWrite(userId, () => changeNutrition(userId, async () => {
      try { return await action(nutritionContext(userId)); }
      finally { recordsChanged(userId); }
    })));

  if (permitted("nutrition:read")) server.registerTool("search_nutrition_foods", {
    title: "Search foods and consumption history",
    description: "Search the catalog for several foods in one call or retrieve known food IDs. Results include per-100 g/ml values, source, typical amount, known piece conversion, and recent logged use. Search by product name, brand, or category; try catalog-language spellings for translated names. An empty query lists popular foods.",
    inputSchema: { queries: z.array(z.string().trim().max(120)).max(8).default([]), foodIds: z.array(id).max(20).default([]),
      limitPerQuery: z.number().int().min(1).max(15).default(5) },
    annotations: readHints, _meta: metadata("nutrition:read"),
  }, ({ queries, foodIds, limitPerQuery }) => read(({ notion, sources }) =>
    findNutritionFoods(notion, sources, queries.length || foodIds.length ? queries : [""], foodIds.map(uuid), limitPerQuery)));

  if (permitted("nutrition:read")) server.registerTool("get_nutrition", {
    title: "Get nutrition overview or history",
    description: "By default returns today’s totals, daily targets, signed remaining amounts, logged entries, day status and frequent foods from the last 30 days. Frequent use does not indicate pantry availability. Supply an inclusive date range for history, per-macro averages of tracked and completed days, and top protein contributors. Null means missing data. Filter entries and food quantities by literal food name, IDs, or explicit timestamp windows. Daily totals always cover the full logged day. Use nextEntryOffset or nextFoodOffset to page.",
    inputSchema: { start: day.optional(), end: day.optional(), includeEntries: z.boolean().optional(), includeFrequent: z.boolean().optional(),
      consumedAfter: consumedAt.optional().describe("Inclusive timestamp; filters entries and food totals."),
      consumedBefore: consumedAt.optional().describe("Exclusive timestamp; filters entries and food totals."),
      timeWindows: z.array(z.object({ after: consumedAt, before: consumedAt })).max(30).optional()
        .describe("Union of explicit calendar windows, such as school hours on several days. Applies to entries and food totals."),
      foodIds: z.array(id).max(50).optional(), foodQuery: z.string().trim().max(120).optional(), includeFoodTotals: z.boolean().default(true),
      foodLimit: z.number().int().min(1).max(100).default(30), foodOffset: z.number().int().min(0).default(0),
      entryLimit: z.number().int().min(1).max(150).default(75), entryOffset: z.number().int().min(0).max(100_000).default(0) },
    outputSchema: { start: day, end: day, timezone: z.string(), targets: macroTotals,
      days: z.array(z.looseObject({ day, totals: macroTotals, remaining: macroTotals, url: z.string(),
        status: z.enum(["untracked", "complete", "probably_complete", "incomplete"]) })),
      averages: z.object({ tracked: averageOutput, completed: averageOutput }),
      counts: z.object({ tracked: z.number().int(), completed: z.number().int(), untracked: z.number().int(), incomplete: z.number().int() }),
      topProteinFoods: z.array(z.object({ ...foodIdentity, entries: z.number().int(), protein: z.number(), entriesWithProtein: z.number().int() })),
      entries: z.array(entryOutput).optional(), nextEntryOffset: z.number().int().nullable().optional(),
      entryCount: z.number().int().optional(), nextFoodOffset: z.number().int().nullable().optional(),
      foodTotalCount: z.number().int().optional(), unknownTimeEntries: z.number().int().optional(),
      foodTotals: z.array(z.object({ ...foodIdentity, unit: z.string(), entries: z.number().int(), entriesWithQuantity: z.number().int(),
        days: z.number().int(), totalQuantity: z.number().nullable(), medianQuantity: z.number().nullable(), estimatedEntries: z.number().int() })).optional(),
      frequentFoods: z.array(z.looseObject({ id: z.string(), name: z.string(), recentCount: z.number().int(),
        lastConsumedDay: day, typicalLoggedQuantity: z.number().nullable() })).optional(),
      frequentlySameDay: z.array(z.object({ foods: z.array(z.object(foodIdentity)), days: z.number().int() })).optional() },
    annotations: readHints, _meta: metadata("nutrition:read"),
  }, input => read(({ notion, sources }) => {
    const firstWindow = input.timeWindows?.map(window => dayOf(window.after)).sort()[0];
    const lastWindow = input.timeWindows?.map(window => dayOf(window.before)).sort().at(-1);
    const start = input.start ?? (input.consumedAfter ? dayOf(input.consumedAfter) : firstWindow ?? input.end ?? today());
    const end = input.end ?? (input.consumedBefore ? dayOf(input.consumedBefore) : lastWindow ?? (input.start || input.consumedAfter ? today() : start));
    return readNutrition(notion, sources, start, end, { ...input, userId,
      includeEntries: input.includeEntries ?? (start === end || Boolean(input.consumedAfter || input.consumedBefore || input.timeWindows?.length || input.foodIds?.length || input.foodQuery)),
      includeFrequent: input.includeFrequent ?? start === end });
  }));

  if (!permitted("nutrition:write")) return;
  server.registerTool("log_nutrition", {
    title: "Log foods in a batch",
    description: "Log up to eight foods. Use a catalog food ID or create a new food profile. Each item reports its own outcome. To check an unconfirmed write, keep the same request ID and details. Only pass recovery after the user confirms the missing booking can be attempted again.",
    inputSchema: { day: day.optional().describe("Default date for the batch; otherwise a supplied consumption time or today."), items: z.array(logItem).min(1).max(8) },
    outputSchema: { results: z.array(z.discriminatedUnion("ok", [
      z.object({ ...batchIndex, requestId, ok: z.literal(true), entry: entryOutput }),
      z.object({ ...batchIndex, requestId, ok: z.literal(false), foodId: id.optional(), day: day.optional(), ...failureFields }),
    ])), balances: balancesOutput },
    annotations: writeHints, _meta: metadata("nutrition:write"),
  }, input => write(async ({ notion, sources }) => {
    const svc = commands(notion, sources, userId);
    const ids = input.items.map(item => uuid(item.requestId));
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "Use a distinct request ID for each item in the batch.");
    const results = [];
    const dates = new Set<string>();
    for (const [index, item] of input.items.entries()) {
      const key = ids[index];
      let food: Food | undefined;
      let date: string | undefined;
      try {
        const selectedDay = dateFor(item.day ?? input.day, item.consumedAt);
        date = selectedDay;
        // Keep relative defaults stable during retries: use the same explicit day when retrying after midnight.
        const { recovery, ...details } = item;
        const intent = { ...details, day: selectedDay };
        const measurement = item.newFood ?? (food = await svc.lookup(uuid(item.foodId)));
        const { value, recorded } = baseQuantity(measurement, item.quantity);
        if (value < 0.01 || value > 100_000) throw new HttpError(400, "The converted quantity must be between 0.01 and 100000.");
        if (item.newFood) food = await svc.createFood(key, item.newFood, intent, recovery?.target === "food" ? recovery.token : undefined);
        await svc.property(sources.entries, requestProperty, "rich_text");
        await svc.property(sources.entries, loggedQuantityProperty, "rich_text");
        const selectedFood = food!;
        const entry = await createEntry(notion, sources, {
          bookingId: key, foodId: selectedFood.id, day: selectedDay, consumedAt: item.consumedAt,
          quantity: value, estimated: item.quantity.estimated, notes: item.notes,
        }, { food: selectedFood, loggedQuantity: recorded, get daily() { return svc.logFor(selectedDay); },
          persist: create => bookNutritionPage(notion, userId, sources.entries, key, intent, create,
            { target: "entry", token: recovery?.target === "entry" ? recovery.token : undefined }) });
        dates.add(entry.day);
        results.push({ index, requestId: key, ok: true, entry: entryResult(entry) });
      } catch (error) {
        results.push({ index, requestId: key, ...(food && { foodId: food.id }), ...(date && { day: date }), ...itemError(error) });
      }
    }
    return { results, balances: await balances(notion, sources, dates) };
  }));

  server.registerTool("save_nutrition_food", {
    title: "Create or edit a food profile",
    description: "Create a standalone food profile using requestId, or deliberately update a profile by ID and revision. Supply the entire profile when editing; historical entries retain the nutrition already recorded. Omit optional piece conversion on edit to keep it, or pass null to clear it. Use log_nutrition when creating and consuming together.",
    inputSchema: {
      change: z.discriminatedUnion("action", [
        z.object({ action: z.literal("create"), requestId, profile, recoveryToken: recoveryToken.optional() }),
        z.object({ action: z.literal("update"), foodId: id, revision: z.string().min(1).max(100), profile }),
      ]),
    },
    annotations: { ...writeHints, destructiveHint: true }, _meta: metadata("nutrition:write"),
  }, ({ change }) => write(async ({ notion, sources }) => {
    const svc = commands(notion, sources, userId);
    if (change.action === "create") return { food: await svc.createFood(uuid(change.requestId), change.profile, change.profile, change.recoveryToken) };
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
    outputSchema: { results: z.array(z.discriminatedUnion("ok", [
      z.object({ ...batchIndex, entryId: id, ok: z.literal(true), entry: entryOutput.optional(),
        deleted: z.literal(true).optional(), affectedDays: z.array(day) }),
      z.object({ ...batchIndex, entryId: id, ok: z.literal(false), ...failureFields }),
    ])), balances: balancesOutput },
    annotations: { ...writeHints, destructiveHint: true }, _meta: metadata("nutrition:write"),
  }, ({ items }) => write(async ({ notion, sources }) => {
    const svc = commands(notion, sources, userId);
    const results = [];
    const dates = new Set<string>();
    for (const [index, item] of items.entries()) {
      const entryId = uuid(item.entryId);
      try {
        const apply = async () => {
          const current = entryItem(await scopedPage(notion, sources.entries, entryId, { includeInactive: item.action === "delete" }));
          if (item.action === "delete") {
            await deleteEntry(notion, sources, entryId, item.revision);
            return { deleted: true, affectedDays: current.day ? [current.day] : [] };
          }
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
          return { entry: entryResult(entry), affectedDays: [current.day, entry.day] };
        };
        const saved = item.requestId ? await writeReceipt(userId, "nutrition-correct", item.requestId, item, apply) : await apply();
        for (const date of saved.affectedDays) if (date) dates.add(date);
        results.push({ index, entryId, ok: true, ...saved });
      } catch (error) { results.push({ index, entryId, ...itemError(error) }); }
    }
    return { results, balances: await balances(notion, sources, dates) };
  }));

  server.registerTool("set_nutrition_day_status", {
    title: "Mark a nutrition day complete or reopen it",
    description: "Set an existing tracked day as complete (include in completed-day averages) or incomplete (reopen). Defaults to today in Europe/Vienna.",
    inputSchema: { day: day.optional(), days: z.array(day).min(1).max(14).optional(), complete: z.boolean() },
    annotations: { ...writeHints, destructiveHint: true }, _meta: metadata("nutrition:write"),
  }, input => write(async ({ notion, sources }) => {
    if (input.day && input.days) throw new HttpError(400, "Supply day or days.");
    if (!input.days) {
      const date = validDay(input.day ?? today());
      await setDayComplete(notion, sources, date, input.complete);
      return { day: date, complete: input.complete };
    }
    const results = [];
    for (const date of [...new Set(input.days)]) {
      try {
        await setDayComplete(notion, sources, date, input.complete);
        results.push({ day: date, complete: input.complete, ok: true });
      } catch (error) { results.push({ day: date, ...itemError(error) }); }
    }
    return { results };
  }));
  server.registerTool("set_nutrition_targets", {
    title: "Update daily nutrition targets",
    description: "Change just the supplied calorie (kcal), protein or fat (grams) targets, effective today. Carbohydrate grams are derived from remaining calories. Use requestId for safe retries.",
    inputSchema: { requestId: requestId.optional(), kcal: z.number().min(1).max(20_000).optional(),
      protein: z.number().min(0).max(1000).optional(), fat: z.number().min(0).max(1000).optional() },
    annotations: writeHints, _meta: metadata("nutrition:write"),
  }, ({ requestId, ...changes }) => write(async ({ notion, sources }) => {
    if (Object.keys(changes).length === 0 || Object.values(changes).every(value => value === undefined))
      throw new HttpError(400, "Supply at least one target.");
    const apply = async () => {
      const previous = await readGoals(notion, sources.goals);
      const { goals } = await setGoals(notion, userId, sources, { ...previous, ...changes });
      return { previous, targets: goals, effectiveDate: today(), timezone: "Europe/Vienna" };
    };
    return requestId ? writeReceipt(userId, "nutrition-targets", requestId, changes, apply) : apply();
  }));
}
