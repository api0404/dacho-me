import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { accountTimezone } from "../../shared/account-calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { pageInput, pageOf } from "../integrations/tool-contract.js";
import { changeNutrition } from "./data.js";
import {
  balances,
  balancesOutput,
  consumedAt,
  dateFor,
  day,
  entryOutput,
  entryResult,
  id,
  macroTotals,
  metadata,
  readHints,
  requestId,
  writeHints,
  type NutritionScope,
} from "./mcp-shared.js";
import { mealModes } from "./meal-fit.js";
import { logItems, logMeal, suggestInput, suggestMeals } from "./meal-plans.js";
import {
  deleteMeal,
  entryIds,
  itemsFromEntries,
  mealEffort,
  mealItems,
  mealName,
  mealNotes,
  readMeals,
  saveMeal,
  type Meal,
} from "./meals.js";
import { normalize } from "./queries.js";

const unit = z.enum(["g", "ml"]);
const revision = z.string().min(1).max(100);
const values = z.object({
  kcal: z.number(),
  protein: z.number(),
  carbs: z.number(),
  fat: z.number(),
});
const mealOutput = z.object({
  id: z.string(),
  name: z.string(),
  // The Notion Command Inbox leaves out saved notes.
  notes: z.string().optional(),
  effort: mealEffort,
  revision: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  totals: values.nullable(),
  macroType: z.enum(["protein", "carbs", "fat"]).nullable(),
  items: z.array(
    z.object({
      position: z.number().int(),
      foodId: z.string(),
      name: z.string(),
      brand: z.string(),
      unit,
      foodUnit: unit.nullable(),
      amountPerPiece: z.number().nullable(),
      macros: macroTotals,
      quantity: z.number(),
      mode: z.enum(mealModes),
      minimum: z.number().nullable(),
      maximum: z.number().nullable(),
      step: z.number().nullable(),
      follows: z.number().int().nullable(),
    }),
  ),
});
const planOutput = z.object({
  meals: z.array(
    z.object({ mealId: z.string(), name: z.string(), effort: mealEffort }),
  ),
  name: z.string(),
  good: z.boolean(),
  misses: z.array(z.string()),
  items: z.array(
    z.object({
      foodId: z.string(),
      name: z.string(),
      unit,
      quantity: z.number(),
      pieces: z.number().nullable(),
      snack: z.boolean(),
      mealId: z.string().nullable(),
    }),
  ),
  totals: values,
  difference: values,
});

const content = {
  name: mealName,
  effort: mealEffort
    .optional()
    .describe(
      "How much work the meal is. New meals are normal; an update without it keeps the saved value.",
    ),
  items: mealItems
    .optional()
    .describe(
      "All ingredients in order. fixed always keeps the saved amount, flexible may move between minimum and maximum in steps, follows keeps its ratio to a flexible ingredient. At most 6 can be flexible.",
    ),
  entryIds: entryIds
    .optional()
    .describe(
      "Instead of items: logged entries to take the foods and amounts from. The 6 with the most calories become flexible from 50% to 150%, the others fixed.",
    ),
};
const mealChange = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    requestId,
    ...content,
    notes: mealNotes.optional(),
  }),
  z.object({
    action: z.literal("update"),
    mealId: id,
    revision,
    ...content,
    notes: mealNotes.optional().describe("Omit to keep the saved notes."),
  }),
  z.object({ action: z.literal("delete"), mealId: id, revision }),
]);

/** Meals whose name or ingredients contain every word of the query. */
function matchingMeals(meals: Meal[], query: string) {
  const terms = normalize(query).split(" ").filter(Boolean);
  return meals.filter((meal) => {
    const text = normalize(
      [
        meal.name,
        ...meal.items.flatMap((item) => [item.name, item.brand]),
      ].join(" "),
    );
    return terms.every((term) => text.includes(term));
  });
}

type Operation = (
  action: () => Promise<Record<string, unknown>>,
) => Promise<CallToolResult>;

export function registerMealTools(
  server: McpServer,
  userId: string,
  {
    read,
    write,
    permitted,
  }: {
    read: Operation;
    write: Operation;
    permitted: (scope: NutritionScope) => boolean;
  },
) {
  if (permitted("nutrition:read")) {
    server.registerTool(
      "get_meals",
      {
        title: "List or search saved meals",
        description:
          "Read saved meals: reusable combinations of catalog foods with amounts, rules and revision, the most recently updated first. query matches words in the meal name and its ingredients. totals are the calories and macros of the saved amounts with the current food profiles; null means that an ingredient cannot be calculated, for example because foodUnit no longer matches unit. macroType is the macro the meal is rich in, derived from totals. A saved meal does not show whether its ingredients are at home. Use suggest_meals to answer what to eat.",
        inputSchema: {
          query: z.string().trim().max(120).optional(),
          mealIds: z.array(id).min(1).max(50).optional(),
          ...pageInput,
        },
        outputSchema: {
          items: z.array(mealOutput),
          total: z.number().int(),
          nextOffset: z.number().int().nullable(),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      ({ limit, offset, mealIds, query = "" }) =>
        read(async () =>
          pageOf(matchingMeals(await readMeals(userId, mealIds), query), {
            limit,
            offset,
          }),
        ),
    );
    server.registerTool(
      "suggest_meals",
      {
        title: "Suggest what to eat",
        description:
          "Answer “What should I eat?” in one call with up to three plans. A plan is one saved meal, adjusted by at most about 20% within its own limits, plus up to three foods marked as snack, at most one of them a drink, in the snack portion of the food. If a meal stays more than 100 kcal short, two saved meals with different main ingredients are tried together; meals then names both. Each item has the mealId it belongs to, null for what two meals share. Good plans come first, ranked by how often and how recently the meal was logged, by effort and by few snacks; good means within 100 kcal, at most 20 g protein below and 15 g fat above the target. Plans that are not good are the closest ones: tell the user what misses says. If no calories are left there are no plans and note says so; suggest nothing then unless the user names a target. Ask how many meals are still to come if it matters. target is what this meal should have. difference is totals minus target. skipped names meals that could not be suggested and why. Nothing is logged, and nothing shows whether an ingredient is at home: if one is missing, call again with its food ID in excludeFoodIds. If the user wants a certain amount of a food, call again with it in lockedFoods. After the user confirmed what was eaten, pass the items of the plan to log_meal, with their changes.",
        inputSchema: suggestInput,
        outputSchema: {
          day,
          mealsLeft: z.number().int(),
          target: values,
          note: z.string().optional(),
          plans: z.array(planOutput),
          skipped: z.array(
            z.object({
              mealId: z.string(),
              name: z.string().nullable(),
              reason: z.string(),
            }),
          ),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      (input) =>
        read(async () => {
          const { plans, ...result } = await suggestMeals(userId, input);
          return {
            ...result,
            plans: plans.map(({ items, ...plan }) => ({
              ...plan,
              items: items.map(
                ({ foodId, name, unit, quantity, pieces, snack, mealId }) => ({
                  foodId,
                  name,
                  unit,
                  quantity,
                  pieces,
                  snack,
                  mealId,
                }),
              ),
            })),
          };
        }),
    );
  }

  if (!permitted("nutrition:write")) return;
  server.registerTool(
    "save_meal",
    {
      title: "Create, edit or delete a saved meal",
      description:
        "Save a combination of catalog foods as a reusable meal, or change or delete one by ID and revision from get_meals. Supply either items or entryIds, for example the entries of today to save them as a meal in one call. An update replaces the name and all ingredients. Foods must exist in the catalog; create missing ones with save_nutrition_food. Food profiles are read live, so a corrected profile changes the next suggestion. Logged entries stay when the meal changes or is deleted. This logs nothing.",
      inputSchema: { change: mealChange },
      outputSchema: {
        meal: mealOutput.optional(),
        deleted: z.string().optional(),
      },
      annotations: { ...writeHints, destructiveHint: true },
      _meta: metadata("nutrition:write"),
    },
    ({ change }) =>
      write(async () => {
        if (change.action === "delete")
          return {
            deleted: await deleteMeal(userId, change.mealId, change.revision),
          };
        const { name, notes, effort, items, entryIds } = change;
        if (Boolean(items) === Boolean(entryIds))
          throw new HttpError(400, "Supply exactly one of items or entryIds.");
        const input = async () => ({
          name,
          notes,
          effort,
          items: items ?? (await itemsFromEntries(userId, entryIds!)),
        });
        if (change.action === "update")
          return {
            meal: await changeNutrition(userId, async () =>
              saveMeal(userId, await input(), {
                id: change.mealId,
                revision: change.revision,
              }),
            ),
          };
        return changeNutrition(userId, () =>
          postgresWriteReceipt(
            userId,
            "nutrition-meal-create",
            change.requestId,
            { name, notes, effort, items, entryIds },
            async () => ({ meal: await saveMeal(userId, await input()) }),
          ),
        );
      }),
  );
  server.registerTool(
    "log_meal",
    {
      title: "Log a meal",
      description:
        "Log what was eaten together as one normal entry per food, all of them or none. Pass the items of a suggest_meals plan unchanged or with the user's changes: amounts can differ and foods can be added, left out or replaced by other catalog foods. Exactly these are logged and nothing is calculated again. The mealId of an item groups its entry under that saved meal and counts as eating it, so a plan of two meals is logged as both. mealId of the call applies to items without their own; omit both for food without a saved meal. A quantity of 0 skips a food. Log only what the user confirmed as eaten. Without day the consumption time or today decides; an omitted consumedAt stays unknown. Reuse the request ID with the same details on retry: it returns the first result. Correct entries afterwards with correct_nutrition_entries.",
      inputSchema: {
        requestId,
        mealId: id.optional(),
        day: day.optional(),
        consumedAt: consumedAt.optional(),
        items: logItems,
      },
      outputSchema: {
        entries: z.array(entryOutput),
        balances: balancesOutput,
      },
      annotations: writeHints,
      _meta: metadata("nutrition:write"),
    },
    ({ requestId, mealId, day, consumedAt, items }) =>
      write(async () => {
        const date = dateFor(day, consumedAt, await accountTimezone(userId));
        const { entries } = await logMeal(
          userId,
          { requestId, day: date, mealId, items },
          { consumedAt },
        );
        return {
          entries: entries.map(entryResult),
          balances: await balances(userId, new Set([date])),
        };
      }),
  );
}
