import { z } from "zod";
import { dayOf, today, validDay } from "../../shared/calendar.js";
import { appOrigin } from "../../shared/origins.js";
import { inSavepoint } from "../../shared/postgres.js";
import { entryTime, quantityUnits, type Entry } from "./data.js";
import { readNutritionDayBalance } from "./queries.js";

export const id = z.uuid().describe("ID returned by this service.");
export const requestId = z
  .uuid()
  .describe(
    "Client-generated UUID for this item. Reuse it with unchanged inputs on retry.",
  );
export const day = z.iso
  .date()
  .describe("Calendar date in the account time zone (YYYY-MM-DD).");
export const consumedAt = z.iso
  .datetime({ offset: true })
  .describe(
    "Actual consumption time in ISO 8601 with timezone; omit when unknown.",
  );
export type NutritionScope = "nutrition:read" | "nutrition:write";
export function dateFor(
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

export const metadata = (scope: NutritionScope) => ({
  securitySchemes: [{ type: "oauth2", scopes: [scope] }],
});
export const readHints = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const writeHints = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const entryResult = ({ bookingId: _booking, ...entry }: Entry) => entry;
export const macroTotals = z.object({
  kcal: z.number().nullable(),
  protein: z.number().nullable(),
  carbs: z.number().nullable(),
  fat: z.number().nullable(),
});
export const entryOutput = z.object({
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
  // Optional, because saved receipts of earlier writes do not have them.
  mealId: z.string().nullable().optional(),
  mealName: z.string().nullable().optional(),
});
export const balancesOutput = z.array(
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
export async function balances(user: string, dates: Set<string>) {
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
