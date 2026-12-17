import { z } from "zod";
import { accountTimezone } from "../../shared/account-calendar.js";
import { calendarFor } from "../../shared/calendar.js";
import { readNutritionDayBalance } from "../nutrition/queries.js";

const metric = z.object({
  consumed: z.number().finite().nonnegative().nullable(),
  target: z.number().finite().nonnegative(),
  remaining: z.number().finite().nullable(),
  unit: z.enum(["kcal","g"]),
});
export const nutritionWidgetSchema = z.object({
  schemaVersion: z.literal(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string(),
  generatedAt: z.string(),
  status: z.enum(["ok","empty","partial"]),
  data: z.object({ energy: metric, protein: metric, carbs: metric, fat: metric }),
});
type Balance = Awaited<ReturnType<typeof readNutritionDayBalance>>;
export function nutritionWidgetDto(balance: Balance, timezone: string, now: Date) {
  const metricFor = (key: keyof Balance["totals"]) => ({
    consumed: balance.count === 0 ? 0 : balance.totals[key],
    target: balance.targets[key],
    remaining: balance.remaining[key] ?? null,
    unit: key === "kcal" ? "kcal" : "g",
  });
  return nutritionWidgetSchema.parse({
    schemaVersion: 1, date: balance.day, timezone, generatedAt: now.toISOString(),
    status: !balance.count ? "empty" : balance.partial ? "partial" : "ok",
    data: { energy: metricFor("kcal"), protein: metricFor("protein"), carbs: metricFor("carbs"), fat: metricFor("fat") },
  });
}
export async function readNutritionWidget(user: string) {
  const timezone = await accountTimezone(user);
  const now = new Date();
  const day = calendarFor(timezone).dayAt(now.getTime());
  return nutritionWidgetDto(await readNutritionDayBalance(user, day), timezone, now);
}
