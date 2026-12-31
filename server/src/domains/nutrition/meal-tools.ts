import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { accountTimezone } from "../../shared/account-calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import {
  failureFields,
  pageInput,
  pageOf,
  toolFailure,
} from "../integrations/tool-contract.js";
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
import {
  deleteMeal,
  entryIds,
  fitSavedMeals,
  fitShare,
  fitTarget,
  itemsFromEntries,
  logItems,
  logMeal,
  mealItems,
  mealName,
  mealNotes,
  readFitTarget,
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
  revision: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  totals: values.nullable(),
  items: z.array(
    z.object({
      position: z.number().int(),
      foodId: z.string(),
      name: z.string(),
      brand: z.string(),
      unit,
      foodUnit: unit.nullable(),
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
const fitOutput = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    mealId: z.string(),
    name: z.string(),
    revision: z.string(),
    status: z.enum(["fits", "below", "above", "no_calories_left"]),
    items: z.array(
      z.object({
        position: z.number().int(),
        foodId: z.string(),
        name: z.string(),
        unit,
        quantity: z.number(),
        savedQuantity: z.number(),
        limit: z.enum(["minimum", "maximum"]).nullable(),
      }),
    ),
    totals: values,
    difference: values,
    exceeding: z.array(
      z.object({
        position: z.number().int(),
        name: z.string(),
        kcal: z.number(),
      }),
    ),
  }),
  z.object({
    ok: z.literal(false),
    mealId: z.string(),
    name: z.string().optional(),
    ...failureFields,
  }),
]);

const content = {
  name: mealName,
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

async function selectMeals(
  user: string,
  { mealIds, query = "" }: { mealIds?: string[]; query?: string },
) {
  const meals = matchingMeals(await readMeals(user, mealIds), query);
  const wanted = mealIds?.map((meal) => meal.toLowerCase()) ?? [];
  return {
    meals,
    missing: [...new Set(wanted)].filter(
      (meal) => !meals.some((found) => found.id === meal),
    ),
  };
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
          "Read saved meals: reusable combinations of catalog foods with amounts, rules and revision, the most recently updated first. query matches words in the meal name and its ingredients. totals are the calories and macros of the saved amounts with the current food profiles; null means that an ingredient cannot be calculated, for example because foodUnit no longer matches unit. A saved meal does not show whether its ingredients are at home. Use fit_meals to calculate amounts for a day.",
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
      ({ limit, offset, ...selection }) =>
        read(async () => {
          const { meals } = await selectMeals(userId, selection);
          return pageOf(meals, { limit, offset });
        }),
    );
    server.registerTool(
      "fit_meals",
      {
        title: "Fit saved meals to what is left of a day",
        description:
          "Answer questions such as “What fits today?” in one call: scale saved meals to the calories and macros left on a day (default: all that is left today), to a share of them, or to an explicit target. Selects meals by ID, or up to limit meals matching query, or else the most recently updated. The best fit comes first. Calories count most, then protein, then carbs and fat. The amounts are suggestions within the saved limits, calculated in code, close to the best result but not guaranteed to be it. Nothing is logged, and nothing shows whether an ingredient is at home, so ask before logging. status describes calories only: fits (within 50 kcal or 3%), below, above or no_calories_left, which returns the saved amounts. difference is totals minus target. limit marks ingredients at their minimum or maximum. exceeding names fixed ingredients that alone exceed the target. Pass mealId and items to log_meal, with changed quantities if the user wants others.",
        inputSchema: {
          mealIds: z.array(id).min(1).max(10).optional(),
          query: z.string().trim().max(120).optional(),
          limit: z.number().int().min(1).max(10).default(10),
          day: day.optional(),
          share: fitShare
            .optional()
            .describe("Share of what is left, such as 0.5. Default 1."),
          target: fitTarget
            .optional()
            .describe("Explicit target instead of day and share."),
        },
        outputSchema: {
          day: day.nullable(),
          target: values,
          results: z.array(fitOutput),
          total: z
            .number()
            .int()
            .describe("Number of matching meals, including those not fitted."),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      ({ mealIds, query, limit, ...input }) =>
        read(async () => {
          const { day, target } = await readFitTarget(userId, input);
          const { meals, missing } = await selectMeals(userId, {
            mealIds,
            query,
          });
          const { fitted, failed } = await fitSavedMeals(
            meals.slice(0, limit),
            target,
          );
          return {
            day,
            target,
            results: [
              ...fitted.map((fit) => ({ ok: true, ...fit })),
              ...failed.map(({ error, ...meal }) => ({
                ok: false,
                ...meal,
                ...toolFailure(error),
              })),
              ...missing.map((mealId) => ({
                ok: false,
                mealId,
                ...toolFailure(new HttpError(404, "Meal not found.")),
              })),
            ],
            total: meals.length,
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
        "Save a combination of catalog foods as a reusable meal, or change or delete one by ID and revision from get_meals. Supply either items or entryIds, for example the entries of today to save them as a meal in one call. An update replaces the name and all ingredients. Foods must exist in the catalog; create missing ones with save_nutrition_food. Food profiles are read live, so a corrected profile changes the next fit. Logged entries never change, not even when the meal is deleted. This logs nothing.",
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
        const { name, notes, items, entryIds } = change;
        if (Boolean(items) === Boolean(entryIds))
          throw new HttpError(400, "Supply exactly one of items or entryIds.");
        const input = async () => ({
          name,
          notes,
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
            { name, notes, items, entryIds },
            async () => ({ meal: await saveMeal(userId, await input()) }),
          ),
        );
      }),
  );
  server.registerTool(
    "log_meal",
    {
      title: "Log a saved meal",
      description:
        "Log a saved meal as one normal entry per ingredient, all of them or none. Pass the items of fit_meals or your own amounts: exactly these are logged and nothing is fitted again. A quantity of 0, or leaving an ingredient out, skips it. Log only what the user confirmed as eaten. Without day the consumption time or today decides; an omitted consumedAt stays unknown. Reuse the request ID with the same details on retry: it returns the first result. Correct entries afterwards with correct_nutrition_entries.",
      inputSchema: {
        requestId,
        mealId: id,
        day: day.optional(),
        consumedAt: consumedAt.optional(),
        items: logItems.describe(
          "Position and quantity per ingredient. Include foodId and unit so that a meal changed in between is noticed.",
        ),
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
          mealId,
          { requestId, day: date, items },
          { consumedAt },
        );
        return {
          entries: entries.map(entryResult),
          balances: await balances(userId, new Set([date])),
        };
      }),
  );
}
