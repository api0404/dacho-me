import { appOrigin } from "../../shared/origins.js";
import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { dayOf, today, validDay } from "../../shared/calendar.js";
import { recordsChanged } from "../../shared/record-events.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import {
  dates,
  failureFields,
  itemResults,
  toolFailure,
  withInboxPolicy,
} from "../integrations/tool-contract.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { inSavepoint } from "../../shared/postgres.js";
import {
  baseQuantity,
  changeNutrition,
  createEntry,
  deleteEntry,
  editEntry,
  entryTime,
  findEntry,
  findFood,
  quantityUnits,
  saveFood,
  setDayComplete,
  setGoals,
  type Entry,
  type Food,
} from "./data.js";
import { mappingStatuses, readMapping, saveComponents } from "./components.js";
import { saveOverrides } from "./food-nutrients.js";
import { searchReferenceFoods } from "./discovery.js";
import { readNutrients } from "./nutrient-report.js";
import {
  findNutritionFoods,
  readNutritionDayBalance,
  readNutrition,
} from "./queries.js";

const id = z.uuid().describe("ID returned by this service.");
const requestId = z
  .uuid()
  .describe(
    "Client-generated UUID for this item. Reuse it with unchanged inputs on retry.",
  );
const day = z.iso
  .date()
  .describe("Calendar date in the account time zone (YYYY-MM-DD).");
const consumedAt = z.iso
  .datetime({ offset: true })
  .describe(
    "Actual consumption time in ISO 8601 with timezone; omit when unknown.",
  );
const notes = z.string().trim().max(800);
const positive = z.number().min(0.01).max(100_000);
const macros = z
  .object({
    kcal: z.number().min(0).max(1_000_000),
    protein: z.number().min(0).max(100_000),
    carbs: z.number().min(0).max(100_000),
    fat: z.number().min(0).max(100_000),
  })
  .describe(
    "Calories and grams of macronutrients for the supplied reference quantity (default 100 g or ml).",
  );
const profile = z.object({
  referenceQuantity: positive
    .optional()
    .describe(
      "Quantity in grams or milliliters represented by the submitted macro values.",
    ),
  name: z.string().trim().min(1).max(150),
  brand: z.string().trim().max(100).default(""),
  category: z.string().trim().max(80).default(""),
  unit: z.enum(["g", "ml"]),
  macros,
  source: z
    .enum(["label", "reference", "estimate"])
    .describe("Use estimate for assistant-estimated nutrition."),
  notes: notes
    .default("")
    .describe(
      "Source details or assumptions, such as ingredients and preparation.",
    ),
  favorite: z.boolean().optional(),
  typical: positive
    .nullable()
    .optional()
    .describe("Typical amount in the profile unit."),
  amountPerPiece: positive
    .nullable()
    .optional()
    .describe("Known g or ml per piece, in the profile unit. Omit if unknown."),
});
const quantity = z.object({
  value: positive,
  unit: z.enum(quantityUnits),
  baseAmountPerUnit: positive
    .optional()
    .describe(
      "For pieces or servings, g or ml per item in the profile unit. Omit for a stored conversion.",
    ),
  estimated: z
    .boolean()
    .optional()
    .describe("Set true when the amount or conversion is estimated."),
});
const components = z
  .array(
    z.object({
      code: z
        .string()
        .trim()
        .min(2)
        .max(40)
        .describe("BLS code from search_reference_foods."),
      grams: z
        .number()
        .positive()
        .max(1000)
        .describe(
          "Grams of this reference food per 100 g or 100 ml of the food.",
        ),
    }),
  )
  .max(40)
  .describe(
    "Reference foods that stand for 100 g or 100 ml of the food, regardless of referenceQuantity. Use one for a plain food and several for a dish. Include density for ml: 100 ml of milk are about 103 g. The grams can add up to less or more than 100, for example with added or evaporated water. An empty list states that the food adds no nutrients and needs the status verified.",
  );
const mappingStatus = z
  .enum(mappingStatuses)
  .describe(
    "Use estimated unless the user or a reliable source confirmed the components and amounts.",
  );
const newFood = profile
  .extend({
    components: components.optional(),
    // No default: it would change the fingerprint of retried requests.
    componentsStatus: mappingStatus
      .optional()
      .describe("Status of components; estimated when omitted."),
  })
  .refine(
    (food) => !food.componentsStatus || food.components,
    "Supply components together with componentsStatus.",
  );
const logItem = z
  .object({
    requestId,
    foodId: id.optional(),
    newFood: newFood.optional(),
    quantity,
    day: day.optional(),
    consumedAt: consumedAt.optional(),
    notes: notes.optional(),
  })
  .refine(
    (item) => Boolean(item.foodId) !== Boolean(item.newFood),
    "Supply exactly one of foodId or newFood.",
  );
const update = z.object({
  action: z.literal("update"),
  requestId: requestId.optional(),
  entryId: id,
  revision: z.string().min(1).max(100),
  foodId: id.optional(),
  quantity: quantity.optional(),
  day: day.optional(),
  refreshMacros: z
    .boolean()
    .optional()
    .describe(
      "Explicitly replace only this entry’s historical nutrition snapshot with the current food profile scaled to its recorded base quantity. Without this flag, same-food quantity edits preserve historical nutrition. Requires compatible units; no new entry is created.",
    ),
  consumedAt: consumedAt.nullable().optional(),
  notes: notes.optional(),
});
const correction = z.discriminatedUnion("action", [
  update,
  z.object({
    action: z.literal("delete"),
    requestId: requestId.optional(),
    entryId: id,
    revision: z.string().min(1).max(100),
  }),
]);

type Profile = z.infer<typeof profile>;
type NutritionScope = "nutrition:read" | "nutrition:write";
type Run = (
  scope: NutritionScope,
  operation: () => Promise<Record<string, unknown>>,
) => Promise<CallToolResult>;

const sourceNames = {
  label: "Etikett",
  reference: "Standardwert",
  estimate: "Schätzung",
};
function profileFields(input: Profile) {
  const macros = Object.fromEntries(
    Object.entries(input.macros).map(([key, value]) => [
      key,
      (value * 100) / (input.referenceQuantity ?? 100),
    ]),
  );
  return { ...input, macros, source: sourceNames[input.source] };
}

function dateFor(
  explicit: string | undefined,
  stamp: string | null | undefined,
  timezone: string,
  fallback = today(timezone),
) {
  const result = validDay(
    explicit ?? (stamp ? dayOf(stamp, timezone) : fallback),
  );
  entryTime(result, stamp, timezone);
  return result;
}

const metadata = (scope: NutritionScope) => ({
  securitySchemes: [{ type: "oauth2", scopes: [scope] }],
});
const readHints = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const writeHints = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const entryResult = ({ bookingId: _booking, ...entry }: Entry) => entry;
const macroTotals = z.object({
  kcal: z.number().nullable(),
  protein: z.number().nullable(),
  carbs: z.number().nullable(),
  fat: z.number().nullable(),
});
const entryOutput = z.object({
  id: z.string(),
  name: z.string(),
  foodId: z.string().nullable(),
  day,
  quantity: z.number().nullable(),
  unit: z.string(),
  macros: macroTotals,
  quantityStatus: z.string(),
  source: z.string(),
  notes: z.string(),
  revision: z.string(),
  createdAt: z.string(),
  consumedAt: z.string().nullable(),
  loggedQuantity: z
    .object({
      value: z.number(),
      unit: z.enum(quantityUnits),
      baseAmountPerUnit: z.number(),
      estimated: z.boolean(),
    })
    .nullable(),
});
const balancesOutput = z.array(
  z.union([
    z.object({
      day,
      count: z.number().int(),
      totals: macroTotals,
      completeness: z.string(),
      confidence: z.string(),
      partial: z.boolean(),
      remaining: macroTotals.nullable(),
      targets: macroTotals.nullable(),
      targetSource: z.enum(["current", "recorded", "current_reference"]),
      url: z.string(),
    }),
    z.object({ day, error: z.string() }),
  ]),
);
const macroWarningsOutput = z
  .array(
    z.object({
      macro: z.enum(["kcal", "protein", "carbs", "fat"]),
      food: z.number(),
      components: z.number(),
    }),
  )
  .describe(
    "Macros per 100 g or ml where the components differ a lot from the food profile. The mapping was still saved.",
  );
const mappingOutput = {
  mapping: z.object({
    unit: z.enum(["g", "ml"]),
    status: z.enum(mappingStatuses),
    revision: z.string(),
    components: z.array(
      z.object({
        code: z.string(),
        grams: z.number(),
        name: z.string().nullable(),
      }),
    ),
  }),
  macroWarnings: macroWarningsOutput,
};
const overridesOutput = z.object({
  unit: z.enum(["g", "ml"]),
  revision: z.string(),
  nutrients: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      unit: z.string().nullable(),
      value: z.number().nullable(),
      source: z.string(),
      status: z.enum(mappingStatuses),
    }),
  ),
});
const share = z.number().nullable();
const assessmentOutput = z.object({
  averagePerDay: z.number().nullable(),
  coveragePercent: share,
  target: z.number().nullable(),
  upperLimit: z.number().nullable(),
  guideline: z.number().nullable(),
  percentOfTarget: z.number().nullable(),
  status: z.enum(["low", "close", "ok", "near", "above"]).nullable(),
  reason: z.string().nullable(),
});
const nutrientOutput = z.object({
  code: z.string(),
  name: z.string(),
  unit: z.string(),
  total: z.number().nullable(),
  coveragePercent: share,
  completeDays: z.object({
    average: z.number().nullable(),
    days: z.number().int(),
    coveragePercent: share,
  }),
  estimatedPercent: share,
  partialEntries: z.number().int(),
  unknownEntries: z.number().int(),
  traceEntries: z.number().int(),
  topSources: z.array(
    z.object({
      foodId: z.string(),
      name: z.string(),
      amount: z.number(),
      percent: share,
      estimated: z.boolean(),
    }),
  ),
  assessment: assessmentOutput.nullable(),
});
const batchIndex = { index: z.number().int() };
const averageOutput = z.record(
  z.string(),
  z.object({ average: z.number().nullable(), days: z.number().int() }),
);
const foodIdentity = { foodId: z.string().nullable(), name: z.string() };

function itemError(error: unknown) {
  if (!(error instanceof HttpError))
    console.error("Nutrition batch item failed", error);
  return { ok: false as const, ...toolFailure(error) };
}

async function balances(user: string, dates: Set<string>) {
  const days = [];
  for (const date of [...dates].sort()) {
    try {
      const balance = await inSavepoint(() =>
        readNutritionDayBalance(user, date),
      );
      days.push({
        ...balance,
        url: `${appOrigin}/nutrition?date=${date}`,
      });
    } catch {
      days.push({
        day: date,
        error:
          "The updated balance could not be read. The item results report the save outcome.",
      });
    }
  }
  return days;
}

export function registerNutritionTools(
  server: McpServer,
  userId: string,
  run: Run,
  permitted: (scope: NutritionScope) => boolean,
) {
  const read = (action: () => Promise<Record<string, unknown>>) =>
    run("nutrition:read", action);
  const write = (action: () => Promise<Record<string, unknown>>) =>
    run("nutrition:write", () =>
      withAccountWrite(userId, async () => {
        try {
          return await action();
        } finally {
          recordsChanged(userId);
        }
      }),
    );

  if (permitted("nutrition:read"))
    server.registerTool(
      "search_nutrition_foods",
      {
        title: "Search foods and consumption history",
        description:
          "Search the catalog for several foods in one call or retrieve known food IDs. Results include per-100 g/ml values, source, typical amount, known piece conversion, and recent logged use. Search by product name, brand, or category; try catalog-language spellings for translated names. nutrientMapping holds the reference components with their revision, or null when none are set. nutrientOverrides holds the own nutrient values per 100 g or ml with their revision, or null; they take precedence over the components. An empty query lists popular foods.",
        inputSchema: {
          queries: z.array(z.string().trim().max(120)).max(8).default([]),
          foodIds: z.array(id).max(20).default([]),
          limitPerQuery: z.number().int().min(1).max(15).default(5),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      ({ queries, foodIds, limitPerQuery }) =>
        read(() =>
          findNutritionFoods(
            userId,
            queries.length || foodIds.length ? queries : [""],
            foodIds.map((id) => id.toLowerCase()),
            limitPerQuery,
          ),
        ),
    );

  if (permitted("nutrition:read"))
    server.registerTool(
      "get_nutrition",
      {
        title: "Get nutrition overview or history",
        description:
          "By default returns today’s totals, daily targets, signed remaining amounts, logged entries, day status and frequent foods from the last 30 days. Frequent use does not indicate pantry availability. Supply an inclusive date range of up to 366 days for history, per-macro averages of tracked and completed days, and top protein contributors. Null means missing data. Filter entries and food quantities by literal food name, IDs, or explicit timestamp windows. Daily totals always cover the full logged day. Ranges over 31 days omit untracked days from days; counts still include them. Use nextEntryOffset or nextFoodOffset to page.",
        inputSchema: {
          start: day.optional(),
          end: day.optional(),
          includeEntries: z.boolean().optional(),
          includeFrequent: z.boolean().optional(),
          includeUntrackedDays: z
            .boolean()
            .optional()
            .describe(
              "Return days without entries. Defaults to true for up to 31 days and false for longer ranges.",
            ),
          consumedAfter: consumedAt
            .optional()
            .describe("Inclusive timestamp; filters entries and food totals."),
          consumedBefore: consumedAt
            .optional()
            .describe("Exclusive timestamp; filters entries and food totals."),
          timeWindows: z
            .array(z.object({ after: consumedAt, before: consumedAt }))
            .max(30)
            .optional()
            .describe(
              "Union of explicit calendar windows, such as school hours on several days. Applies to entries and food totals.",
            ),
          foodIds: z.array(id).max(50).optional(),
          foodQuery: z.string().trim().max(120).optional(),
          includeFoodTotals: z.boolean().default(true),
          foodLimit: z.number().int().min(1).max(100).default(30),
          foodOffset: z.number().int().min(0).default(0),
          entryLimit: z.number().int().min(1).max(150).default(75),
          entryOffset: z.number().int().min(0).max(100_000).default(0),
        },
        outputSchema: {
          start: day,
          end: day,
          timezone: z.string(),
          targets: macroTotals,
          days: z.array(
            z.looseObject({
              day,
              totals: macroTotals,
              remaining: macroTotals,
              url: z.string(),
              status: z.enum([
                "untracked",
                "complete",
                "probably_complete",
                "incomplete",
              ]),
            }),
          ),
          untrackedDaysOmitted: z.boolean(),
          averages: z.object({
            tracked: averageOutput,
            completed: averageOutput,
          }),
          counts: z.object({
            tracked: z.number().int(),
            completed: z.number().int(),
            untracked: z.number().int(),
            incomplete: z.number().int(),
          }),
          topProteinFoods: z.array(
            z.object({
              ...foodIdentity,
              entries: z.number().int(),
              protein: z.number(),
              entriesWithProtein: z.number().int(),
            }),
          ),
          entries: z.array(entryOutput).optional(),
          nextEntryOffset: z.number().int().nullable().optional(),
          entryCount: z.number().int().optional(),
          nextFoodOffset: z.number().int().nullable().optional(),
          foodTotalCount: z.number().int().optional(),
          unknownTimeEntries: z.number().int().optional(),
          foodTotals: z
            .array(
              z.object({
                ...foodIdentity,
                unit: z.string(),
                entries: z.number().int(),
                entriesWithQuantity: z.number().int(),
                days: z.number().int(),
                totalQuantity: z.number().nullable(),
                medianQuantity: z.number().nullable(),
                estimatedEntries: z.number().int(),
              }),
            )
            .optional(),
          frequentFoods: z
            .array(
              z.looseObject({
                id: z.string(),
                name: z.string(),
                recentCount: z.number().int(),
                lastConsumedDay: day,
                typicalLoggedQuantity: z.number().nullable(),
              }),
            )
            .optional(),
          frequentlySameDay: z
            .array(
              z.object({
                foods: z.array(z.object(foodIdentity)),
                days: z.number().int(),
              }),
            )
            .optional(),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      (input) =>
        read(async () => {
          const timezone = await accountTimezone(userId);
          const firstWindow = input.timeWindows
            ?.map((window) => dayOf(window.after, timezone))
            .sort()[0];
          const lastWindow = input.timeWindows
            ?.map((window) => dayOf(window.before, timezone))
            .sort()
            .at(-1);
          const start =
            input.start ??
            (input.consumedAfter
              ? dayOf(input.consumedAfter, timezone)
              : (firstWindow ?? input.end ?? (await accountToday(userId))));
          const end =
            input.end ??
            (input.consumedBefore
              ? dayOf(input.consumedBefore, timezone)
              : (lastWindow ??
                (input.start || input.consumedAfter
                  ? await accountToday(userId)
                  : start)));
          return readNutrition(userId, start, end, {
            ...input,
            includeEntries:
              input.includeEntries ??
              (start === end ||
                Boolean(
                  input.consumedAfter ||
                  input.consumedBefore ||
                  input.timeWindows?.length ||
                  input.foodIds?.length ||
                  input.foodQuery,
                )),
            includeFrequent: input.includeFrequent ?? start === end,
          });
        }),
    );

  if (permitted("nutrition:read"))
    server.registerTool(
      "search_reference_foods",
      {
        title: "Search BLS reference foods",
        description:
          "Search the public German BLS reference by several terms in one call, in German or English, or by BLS code. Every word of a term must occur in the name, and BLS often separates words, so prefer short base words such as hafer flocken over haferflocken. Use the codes in set_food_components. Values are per 100 g. foodId is the personal food a reference was imported as, or null. available is false when the reference data is not installed.",
        inputSchema: {
          queries: z.array(z.string().trim().min(2).max(120)).min(1).max(10),
          limitPerQuery: z.number().int().min(1).max(24).default(8),
        },
        outputSchema: {
          available: z.boolean(),
          searches: z.array(
            z.object({
              query: z.string(),
              items: z.array(
                z.object({
                  code: z.string(),
                  name: z.string(),
                  englishName: z.string(),
                  macros: macroTotals,
                  foodId: z.string().nullable(),
                }),
              ),
            }),
          ),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      ({ queries, limitPerQuery }) =>
        read(async () => {
          const searches = [];
          let available = true;
          for (const query of queries) {
            const found = await searchReferenceFoods(
              userId,
              query,
              limitPerQuery,
            );
            available = found.available;
            searches.push({
              query,
              items: found.foods.map((food) => ({
                code: food.id,
                name: food.name,
                englishName: food.englishName,
                macros: food.macros,
                foodId: food.foodId,
              })),
            });
          }
          return { available, searches };
        }),
    );

  if (permitted("nutrition:read"))
    server.registerTool(
      "get_nutrients",
      {
        title: "Get vitamins, minerals and other nutrients",
        description:
          "Calculate nutrients from logged amounts and, for each food, its own values (set_food_nutrients) or else its reference components, for up to 366 days (default: the last 7 days including today). Null means unknown, never zero. total is the known amount and therefore a minimum while coveragePercent is below 100. coveragePercent is the share of logged calories from entries whose value is fully known; entries without calories do not affect it. completeDays averages days marked complete. estimatedPercent is the share of the amount that comes from values with the status estimated: that of the own value where one is used, otherwise that of the components. partialEntries and unknownEntries are counted entries with some or all values missing. traceEntries contain traces too small to quantify, counted as 0. unmapped lists foods without usable components, highest calories first; map them with set_food_components. With the reason own_values_only their own values are counted and all other nutrients are unknown. assessment compares each nutrient with the reference values that the user chose in Settings, exactly like the Nutrients page. It uses only complete days before today, so its averagePerDay can differ from completeDays.average. status is low (below 80% of the target after allowing for coverage), close (just below), ok (target reached, or within the guideline), near (at least 80% of the upper limit) or above (over the guideline, sodium only). A null status has a reason. target, upperLimit and guideline are per day in the unit of the nutrient. epaDha is the sum of EPA and DHA, which are rated together. The top-level assessment names source and age group and counts how many of the rated nutrients are covered, always over all of them, also when you select nutrients. Without date of birth or sex every assessment is null and note says why. Values are not a medical assessment.",
        inputSchema: {
          start: day.optional(),
          end: day.optional(),
          nutrients: z
            .array(z.string().trim().min(1).max(20))
            .min(1)
            .max(40)
            .optional()
            .describe(
              "BLS component codes such as FE, MG, VITB12 or FASAT. Defaults to fiber, vitamins, minerals and omega-3.",
            ),
          sourceLimit: z.number().int().min(0).max(10).default(3),
          unmappedLimit: z.number().int().min(0).max(100).default(20),
        },
        outputSchema: {
          start: day,
          end: day,
          referenceRelease: z.string().nullable(),
          entries: z.object({
            total: z.number().int(),
            mapped: z.number().int(),
            withoutKcal: z.number().int(),
          }),
          kcal: z.number(),
          mappedKcalPercent: share,
          estimatedKcalPercent: share,
          trackedDays: z.number().int(),
          completeDays: z.number().int(),
          nutrients: z.array(nutrientOutput),
          epaDha: z
            .object({
              name: z.string(),
              unit: z.string(),
              averagePerDay: z.number().nullable(),
              coveragePercent: share,
              assessment: assessmentOutput.nullable(),
            })
            .nullable(),
          assessment: z.object({
            source: z.string(),
            ageGroup: z
              .object({
                from: z.number().int(),
                to: z.number().int().nullable(),
              })
              .nullable(),
            completeDays: z.number().int(),
            covered: z.number().int().nullable(),
            rated: z.number().int().nullable(),
            note: z.string().nullable(),
          }),
          unmapped: z.array(
            z.object({
              ...foodIdentity,
              unit: z.string(),
              reason: z.enum([
                "no_food",
                "not_mapped",
                "own_values_only",
                "unit_mismatch",
                "no_quantity",
              ]),
              entries: z.number().int(),
              kcal: z.number().nullable(),
            }),
          ),
          unmappedCount: z.number().int(),
          warnings: z.array(
            z.object({
              foodId: z.string(),
              name: z.string(),
              macros: macroWarningsOutput,
              missingCodes: z.array(z.string()),
            }),
          ),
        },
        annotations: readHints,
        _meta: metadata("nutrition:read"),
      },
      ({ start, end, ...options }) =>
        read(async () => {
          const range = dates({ start, end }, 7, await accountToday(userId));
          return readNutrients(userId, range.start, range.end, options);
        }),
    );

  if (!permitted("nutrition:write")) return;
  server.registerTool(
    "log_nutrition",
    {
      title: "Log foods in a batch",
      description:
        "Log up to eight foods. Use a catalog food ID or create a new food profile, optionally with its reference components for vitamins and minerals. Each item reports its own outcome. To check an unconfirmed write, keep the same request ID and details. The same request ID returns the outcome of an already saved item.",
      inputSchema: {
        day: day
          .optional()
          .describe(
            "Default date for the batch; otherwise a supplied consumption time or today.",
          ),
        items: z.array(logItem).min(1).max(8),
      },
      outputSchema: {
        results: z.array(
          z.discriminatedUnion("ok", [
            z.object({
              ...batchIndex,
              requestId,
              ok: z.literal(true),
              entry: entryOutput,
              nutrientMapping: z.object(mappingOutput).optional(),
            }),
            z.object({
              ...batchIndex,
              requestId,
              ok: z.literal(false),
              foodId: id.optional(),
              day: day.optional(),
              ...failureFields,
            }),
          ]),
        ),
        balances: balancesOutput,
      },
      annotations: writeHints,
      _meta: withInboxPolicy(metadata("nutrition:write"), {
        returnsOwnNotes: true,
      }),
    },
    (input) =>
      write(async () => {
        const ids = input.items.map((item) => item.requestId.toLowerCase());
        if (new Set(ids).size !== ids.length)
          throw new HttpError(
            400,
            "Use a distinct request ID for each item in the batch.",
          );
        const results = [];
        const dates = new Set<string>();
        for (const [index, item] of input.items.entries()) {
          const key = ids[index];
          let food: Food | undefined;
          let date: string | undefined;
          try {
            const selectedDay = dateFor(
              item.day ?? input.day,
              item.consumedAt,
              await accountTimezone(userId),
            );
            date = selectedDay;
            // The inbox retains the nutrition lock across the batch. Take it before
            // per-item receipts in both transports to avoid reversing lock order.
            const { entry, nutrientMapping } = await inSavepoint(() =>
              changeNutrition(userId, async () => {
                const entry = await postgresWriteReceipt(
                  userId,
                  "nutrition-log",
                  key,
                  { ...item, day: selectedDay },
                  async () => {
                    const measurement =
                      item.newFood ??
                      (food = await findFood(userId, item.foodId));
                    const { value, recorded } = baseQuantity(
                      measurement,
                      item.quantity,
                    );
                    if (value < 0.01 || value > 100_000)
                      throw new HttpError(
                        400,
                        "The converted quantity must be between 0.01 and 100000.",
                      );
                    if (item.newFood)
                      food = await saveFood(
                        userId,
                        profileFields(item.newFood),
                      );
                    if (item.newFood?.components)
                      await saveComponents(userId, {
                        foodId: food!.id,
                        unit: item.newFood.unit,
                        status: item.newFood.componentsStatus ?? "estimated",
                        components: item.newFood.components,
                      });
                    return createEntry(
                      userId,
                      {
                        bookingId: key,
                        foodId: food!.id,
                        day: selectedDay,
                        consumedAt: item.consumedAt,
                        quantity: value,
                        estimated: item.quantity.estimated,
                        notes: item.notes,
                      },
                      recorded,
                    );
                  },
                );
                return {
                  entry,
                  nutrientMapping:
                    item.newFood?.components &&
                    (await readMapping(userId, entry.foodId!)),
                };
              }),
            );
            dates.add(entry.day);
            results.push({
              index,
              requestId: key,
              ok: true,
              entry: entryResult(entry),
              ...(nutrientMapping && { nutrientMapping }),
            });
          } catch (error) {
            results.push({
              index,
              requestId: key,
              // A new food is rolled back together with its entry.
              ...(food && !item.newFood && { foodId: food.id }),
              ...(date && { day: date }),
              ...itemError(error),
            });
          }
        }
        return { results, balances: await balances(userId, dates) };
      }),
  );

  server.registerTool(
    "set_food_components",
    {
      title: "Set the reference components of foods",
      description:
        "Map up to 20 foods to BLS reference foods, so that get_nutrients can calculate vitamins and minerals for past and future entries. Each item replaces the whole mapping of its food. Omit revision for a food without a mapping; otherwise read nutrientMapping with search_nutrition_foods and pass its revision. Food macros and logged entries never change. Check macroWarnings: a large difference often means a wrong reference, raw instead of cooked, or a missing density. Results are per item. Reuse the request ID with the same details on retry.",
      inputSchema: {
        items: z
          .array(
            z.object({
              requestId,
              foodId: id,
              revision: z.string().min(1).max(100).optional(),
              unit: z
                .enum(["g", "ml"])
                .describe("Must match the unit of the food profile."),
              status: mappingStatus,
              components,
            }),
          )
          .min(1)
          .max(20),
      },
      outputSchema: {
        results: z.array(
          z.discriminatedUnion("ok", [
            z.object({
              ...batchIndex,
              foodId: id,
              ok: z.literal(true),
              ...mappingOutput,
            }),
            z.object({
              ...batchIndex,
              foodId: id,
              ok: z.literal(false),
              ...failureFields,
            }),
          ]),
        ),
      },
      annotations: { ...writeHints, destructiveHint: true },
      _meta: metadata("nutrition:write"),
    },
    ({ items }) =>
      write(async () => {
        const ids = items.map((item) => item.requestId.toLowerCase());
        if (new Set(ids).size !== ids.length)
          throw new HttpError(
            400,
            "Use a distinct request ID for each item in the batch.",
          );
        const results = await itemResults(items, (item, index) =>
          changeNutrition(userId, () =>
            postgresWriteReceipt(
              userId,
              "nutrition-components",
              ids[index],
              item,
              () =>
                saveComponents(userId, {
                  ...item,
                  foodId: item.foodId.toLowerCase(),
                }),
            ),
          ),
        );
        return {
          results: results.map((result, index) => ({
            ...result,
            foodId: items[index].foodId.toLowerCase(),
          })),
        };
      }),
  );

  server.registerTool(
    "set_food_nutrients",
    {
      title: "Set own nutrient values of foods",
      description:
        "Set own vitamin, mineral and other nutrient values for up to 20 foods, for example from a label or for fortified products and supplements. An own value replaces what the reference components give for that nutrient; all other nutrients still come from the components, or are unknown without them. Values are per 100 g or 100 ml of the food itself, in the fixed unit of the nutrient code, so convert label values per serving first. Each item replaces all own values of its food: include the existing ones that should stay, and leave one out to return to the components. An empty list removes all. Omit revision for a food without own values; otherwise read nutrientOverrides with search_nutrition_foods and pass its revision. Applies to past and future entries. Food macros and logged entries never change. Check the returned units. Results are per item. Reuse the request ID with the same details on retry.",
      inputSchema: {
        items: z
          .array(
            z.object({
              requestId,
              foodId: id,
              revision: z.string().min(1).max(100).optional(),
              unit: z
                .enum(["g", "ml"])
                .describe("Must match the unit of the food profile."),
              nutrients: z
                .array(
                  z.object({
                    code: z
                      .string()
                      .trim()
                      .min(1)
                      .max(20)
                      .describe(
                        "BLS component code such as VITC, VITK or FIBT. Not for calories and macros.",
                      ),
                    value: z
                      .number()
                      .min(0)
                      .nullable()
                      .describe(
                        "Per 100 g or ml in the unit that get_nutrients shows for the code. 0 is a real zero. null states that the amount is unknown and also hides the value of the components.",
                      ),
                    source: z
                      .string()
                      .trim()
                      .min(1)
                      .max(500)
                      .describe("Where the value comes from, as text or URL."),
                    status: z
                      .enum(mappingStatuses)
                      .describe(
                        "Use estimated unless the user or a reliable source confirmed the value.",
                      ),
                  }),
                )
                .max(100),
            }),
          )
          .min(1)
          .max(20),
      },
      outputSchema: {
        results: z.array(
          z.discriminatedUnion("ok", [
            z.object({
              ...batchIndex,
              foodId: id,
              ok: z.literal(true),
              overrides: overridesOutput.nullable(),
            }),
            z.object({
              ...batchIndex,
              foodId: id,
              ok: z.literal(false),
              ...failureFields,
            }),
          ]),
        ),
      },
      annotations: { ...writeHints, destructiveHint: true },
      _meta: metadata("nutrition:write"),
    },
    ({ items }) =>
      write(async () => {
        const ids = items.map((item) => item.requestId.toLowerCase());
        if (new Set(ids).size !== ids.length)
          throw new HttpError(
            400,
            "Use a distinct request ID for each item in the batch.",
          );
        const results = await itemResults(items, (item, index) =>
          changeNutrition(userId, () =>
            postgresWriteReceipt(
              userId,
              "nutrition-food-nutrients",
              ids[index],
              item,
              () =>
                saveOverrides(userId, {
                  ...item,
                  foodId: item.foodId.toLowerCase(),
                }),
            ),
          ),
        );
        return {
          results: results.map((result, index) => ({
            ...result,
            foodId: items[index].foodId.toLowerCase(),
          })),
        };
      }),
  );

  server.registerTool(
    "save_nutrition_food",
    {
      title: "Create or edit a food profile",
      description:
        "Create a standalone food profile using requestId, or deliberately update a profile by ID and revision. Supply the entire profile when editing; historical entries retain the nutrition already recorded. Omit optional piece conversion on edit to keep it, or pass null to clear it. Use log_nutrition when creating and consuming together.",
      inputSchema: {
        change: z.discriminatedUnion("action", [
          z.object({ action: z.literal("create"), requestId, profile }),
          z.object({
            action: z.literal("update"),
            foodId: id,
            revision: z.string().min(1).max(100),
            profile,
          }),
        ]),
      },
      annotations: { ...writeHints, destructiveHint: true },
      _meta: metadata("nutrition:write"),
    },
    ({ change }) =>
      write(async () => {
        if (change.action === "create")
          return changeNutrition(userId, () =>
            postgresWriteReceipt(
              userId,
              "nutrition-food-create",
              change.requestId,
              change.profile,
              async () => ({
                food: await saveFood(userId, profileFields(change.profile)),
              }),
            ),
          );
        return {
          food: await saveFood(
            userId,
            profileFields(change.profile),
            change.foodId,
            change.revision,
          ),
        };
      }),
  );

  server.registerTool(
    "correct_nutrition_entries",
    {
      title: "Correct or delete logged nutrition entries",
      description:
        "Batch targeted changes. Read entry IDs and revisions with get_nutrition first. Update just the fields supplied. To replace the food, provide its ID and a quantity; this updates the entry, not either profile. Set refreshMacros=true to deliberately recompute the selected entry from its current profile without replacing its ID or creation time. To move an entry by date alone, its old time is cleared; supply the new timestamp to retain an exact time. Delete only the specified entries. Results are per item.",
      inputSchema: { items: z.array(correction).min(1).max(8) },
      outputSchema: {
        results: z.array(
          z.discriminatedUnion("ok", [
            z.object({
              ...batchIndex,
              entryId: id,
              ok: z.literal(true),
              entry: entryOutput.optional(),
              deleted: z.literal(true).optional(),
              affectedDays: z.array(day),
            }),
            z.object({
              ...batchIndex,
              entryId: id,
              ok: z.literal(false),
              ...failureFields,
            }),
          ]),
        ),
        balances: balancesOutput,
      },
      annotations: { ...writeHints, destructiveHint: true },
      _meta: metadata("nutrition:write"),
    },
    ({ items }) =>
      write(async () => {
        const results = [];
        const dates = new Set<string>();
        for (const [index, item] of items.entries()) {
          const entryId = item.entryId.toLowerCase();
          try {
            const apply = async () => {
              if (item.action === "delete") {
                const removed = await deleteEntry(
                  userId,
                  entryId,
                  item.revision,
                );
                return { deleted: true as const, affectedDays: [removed] };
              }
              const current = await findEntry(userId, entryId);
              const foodId = item.foodId?.toLowerCase() ?? current.foodId;
              if (item.foodId && foodId !== current.foodId && !item.quantity)
                throw new HttpError(
                  400,
                  "Supply a quantity in the replacement food’s unit.",
                );
              if (item.quantity && !foodId)
                throw new HttpError(
                  422,
                  "Select a food profile before changing the quantity.",
                );
              const date = dateFor(
                item.day,
                item.consumedAt,
                await accountTimezone(userId),
                current.day,
              );
              const food =
                item.quantity && foodId
                  ? await findFood(userId, foodId)
                  : undefined;
              const measurement =
                food && item.quantity
                  ? baseQuantity(food, item.quantity)
                  : undefined;
              const entry = await editEntry(
                userId,
                entryId,
                {
                  revision: item.revision,
                  foodId: item.foodId,
                  day: date,
                  consumedAt: item.consumedAt,
                  notes: item.notes,
                  quantity: measurement?.value,
                  estimated: measurement?.recorded.estimated,
                  unit: food?.unit,
                  refreshMacros: item.refreshMacros,
                },
                measurement?.recorded,
              );
              return {
                entry: entryResult(entry),
                affectedDays: [...new Set([current.day, entry.day])],
              };
            };
            const saved = await inSavepoint(() =>
              changeNutrition(userId, () =>
                item.requestId
                  ? postgresWriteReceipt(
                      userId,
                      "nutrition-correct",
                      item.requestId,
                      item,
                      apply,
                    )
                  : apply(),
              ),
            );
            for (const date of saved.affectedDays) if (date) dates.add(date);
            results.push({ index, entryId, ok: true, ...saved });
          } catch (error) {
            results.push({ index, entryId, ...itemError(error) });
          }
        }
        return { results, balances: await balances(userId, dates) };
      }),
  );

  server.registerTool(
    "set_nutrition_day_status",
    {
      title: "Mark a nutrition day complete or reopen it",
      description:
        "Set an existing tracked day as complete (include in completed-day averages) or incomplete (reopen). Defaults to today in the account time zone.",
      inputSchema: {
        day: day.optional(),
        days: z.array(day).min(1).max(14).optional(),
        complete: z.boolean(),
      },
      annotations: { ...writeHints, destructiveHint: true },
      _meta: metadata("nutrition:write"),
    },
    (input) =>
      write(async () => {
        if (input.day && input.days)
          throw new HttpError(400, "Supply day or days.");
        if (!input.days) {
          const date = validDay(input.day ?? (await accountToday(userId)));
          await setDayComplete(userId, date, input.complete);
          return {
            day: date,
            complete: input.complete,
            balances: await balances(userId, new Set([date])),
          };
        }
        const results = [];
        for (const date of [...new Set(input.days)]) {
          try {
            await inSavepoint(() =>
              setDayComplete(userId, date, input.complete),
            );
            results.push({ day: date, complete: input.complete, ok: true });
          } catch (error) {
            results.push({ day: date, ...itemError(error) });
          }
        }
        return {
          results,
          balances: await balances(
            userId,
            new Set(results.filter((item) => item.ok).map((item) => item.day)),
          ),
        };
      }),
  );
  server.registerTool(
    "set_nutrition_targets",
    {
      title: "Update daily nutrition targets",
      description:
        "Change just the supplied calorie (kcal), protein or fat (grams) targets, effective today. Carbohydrate grams are derived from remaining calories. Use requestId for safe retries.",
      inputSchema: {
        requestId: requestId.optional(),
        kcal: z.number().min(1).max(20_000).optional(),
        protein: z.number().min(0).max(1000).optional(),
        fat: z.number().min(0).max(1000).optional(),
      },
      annotations: writeHints,
      _meta: metadata("nutrition:write"),
    },
    ({ requestId, ...changes }) =>
      write(async () => {
        if (
          Object.keys(changes).length === 0 ||
          Object.values(changes).every((value) => value === undefined)
        )
          throw new HttpError(400, "Supply at least one target.");
        const apply = async () => {
          const { previous, goals, effectiveDate } = await setGoals(
            userId,
            changes,
            true,
          );
          return {
            previous,
            targets: goals,
            effectiveDate,
            timezone: await accountTimezone(userId),
            balances: await balances(userId, new Set([effectiveDate])),
          };
        };
        return requestId
          ? changeNutrition(userId, () =>
              postgresWriteReceipt(
                userId,
                "nutrition-targets",
                requestId,
                changes,
                apply,
              ),
            )
          : apply();
      }),
  );
}
