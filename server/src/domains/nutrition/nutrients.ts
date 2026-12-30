import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import {
  macroWarnings,
  readMappings,
  readValue,
  type Mapping,
} from "./components.js";
import { nutritionDayComplete, type Entry } from "./data.js";
import { nutritionDays } from "./queries.js";

// Shown unless the caller names other BLS components. Units come from the data.
const defaultNutrients: Record<string, string> = {
  FIBT: "Fiber",
  VITAA: "Vitamin A (RAE)",
  VITD: "Vitamin D",
  VITE: "Vitamin E",
  VITK: "Vitamin K",
  THIA: "Vitamin B1 (thiamin)",
  RIBF: "Vitamin B2 (riboflavin)",
  NIAEQ: "Niacin equivalents",
  PANTAC: "Pantothenic acid",
  VITB6: "Vitamin B6",
  BIOT: "Biotin",
  FOL: "Folate equivalents",
  VITB12: "Vitamin B12",
  VITC: "Vitamin C",
  NA: "Sodium",
  CLD: "Chloride",
  K: "Potassium",
  CA: "Calcium",
  MG: "Magnesium",
  P: "Phosphorus",
  FE: "Iron",
  ZN: "Zinc",
  ID: "Iodine",
  CU: "Copper",
  MN: "Manganese",
  FD: "Fluoride",
  CR: "Chromium",
  MO: "Molybdenum",
  FAPUN3: "Omega-3 fatty acids",
  "F20:5CN3": "EPA",
  "F22:6CN3": "DHA",
};

export type Nutrient = { code: string; name: string; unit: string };
type NutrientDay = { day: string; completeness: string; entries: Entry[] };
type Reason = "no_food" | "not_mapped" | "unit_mismatch" | "no_quantity";

const precise = (value: number) => Number(value.toPrecision(6));
const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

function uncoveredReason(
  entry: Entry,
  mapping: Mapping | undefined,
): Reason | null {
  if (!entry.foodId) return "no_food";
  if (!mapping) return "not_mapped";
  if (entry.unit !== mapping.unit) return "unit_mismatch";
  return entry.quantity === null ? "no_quantity" : null;
}

/** What one entry adds. Known parts count even when another component is unknown. */
function contribution(quantity: number, mapping: Mapping, code: string) {
  let amount = 0,
    known = 0,
    trace = false;
  for (const component of mapping.components) {
    const reading = readValue(component.values[code]);
    if (!reading) continue;
    known++;
    trace ||= reading.trace;
    amount += (((quantity / 100) * component.grams) / 100) * reading.amount;
  }
  const complete = known === mapping.components.length;
  return { amount, trace, complete, any: complete || known > 0 };
}

export function computeNutrients(
  days: NutrientDay[],
  mappings: Map<string, Mapping>,
  nutrients: Nutrient[],
  sourceLimit = 3,
) {
  const entries = days.flatMap((day) => {
    const complete =
      day.entries.length > 0 && nutritionDayComplete(day.completeness);
    return day.entries.map((entry) => {
      const mapping = entry.foodId ? mappings.get(entry.foodId) : undefined;
      return {
        entry,
        mapping,
        day: day.day,
        complete,
        kcal: entry.macros.kcal ?? 0,
        reason: uncoveredReason(entry, mapping),
      };
    });
  });
  const energy = (items: typeof entries) =>
    items.reduce((sum, item) => sum + item.kcal, 0);
  const totalKcal = energy(entries),
    completeKcal = energy(entries.filter((item) => item.complete));
  const mapped = entries.filter((item) => item.reason === null);

  const results = nutrients.map((nutrient) => {
    let total: number | null = null,
      estimated = 0,
      coveredKcal = 0,
      coveredCompleteKcal = 0,
      partialEntries = 0,
      unknownEntries = 0,
      traceEntries = 0;
    const byDay = new Map<string, number>();
    const sources = new Map<
      string,
      { foodId: string; name: string; amount: number; estimated: boolean }
    >();
    for (const { entry, mapping, day, complete, kcal } of mapped) {
      const part = contribution(entry.quantity!, mapping!, nutrient.code);
      if (part.complete) {
        coveredKcal += kcal;
        if (complete) coveredCompleteKcal += kcal;
      } else if (part.any) partialEntries++;
      else unknownEntries++;
      if (!part.any) continue;
      if (part.trace) traceEntries++;
      total = (total ?? 0) + part.amount;
      if (mapping!.status === "estimated") estimated += part.amount;
      if (complete) byDay.set(day, (byDay.get(day) ?? 0) + part.amount);
      const source = sources.get(entry.foodId!) ?? {
        foodId: entry.foodId!,
        name: mapping!.food.name,
        amount: 0,
        estimated: mapping!.status === "estimated",
      };
      source.amount += part.amount;
      sources.set(entry.foodId!, source);
    }
    const daily = [...byDay.values()];
    return {
      ...nutrient,
      total: total === null ? null : precise(total),
      coveragePercent: percent(coveredKcal, totalKcal),
      completeDays: {
        average: daily.length
          ? precise(daily.reduce((sum, value) => sum + value, 0) / daily.length)
          : null,
        days: daily.length,
        coveragePercent: percent(coveredCompleteKcal, completeKcal),
      },
      estimatedPercent: total === null ? null : percent(estimated, total),
      partialEntries,
      unknownEntries,
      traceEntries,
      topSources: [...sources.values()]
        .filter((source) => source.amount > 0)
        .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))
        .slice(0, sourceLimit)
        .map((source) => ({
          ...source,
          amount: precise(source.amount),
          percent: percent(source.amount, total!),
        })),
    };
  });

  const uncovered = new Map<
    string,
    {
      foodId: string | null;
      name: string;
      unit: string;
      reason: Reason;
      entries: number;
      kcal: number | null;
    }
  >();
  for (const { entry, reason } of entries) {
    if (!reason) continue;
    const key = JSON.stringify([
      entry.foodId ?? entry.name,
      entry.unit,
      reason,
    ]);
    const item = uncovered.get(key) ?? {
      foodId: entry.foodId,
      name: entry.name,
      unit: entry.unit,
      reason,
      entries: 0,
      kcal: null,
    };
    item.entries++;
    if (entry.macros.kcal !== null)
      item.kcal = (item.kcal ?? 0) + entry.macros.kcal;
    uncovered.set(key, item);
  }

  const used = [...new Set(mapped.map((item) => item.mapping!))];
  return {
    entries: {
      total: entries.length,
      mapped: mapped.length,
      withoutKcal: entries.filter((item) => item.entry.macros.kcal === null)
        .length,
    },
    kcal: precise(totalKcal),
    mappedKcalPercent: percent(energy(mapped), totalKcal),
    estimatedKcalPercent: percent(
      energy(mapped.filter((item) => item.mapping!.status === "estimated")),
      totalKcal,
    ),
    trackedDays: days.filter((day) => day.entries.length).length,
    completeDays: new Set(
      entries.filter((item) => item.complete).map((item) => item.day),
    ).size,
    nutrients: results,
    unmapped: [...uncovered.values()]
      .map((item) => ({
        ...item,
        kcal: item.kcal === null ? null : precise(item.kcal),
      }))
      .sort(
        (a, b) =>
          (b.kcal ?? -1) - (a.kcal ?? -1) || a.name.localeCompare(b.name),
      ),
    warnings: used.flatMap((mapping) => {
      const macros = macroWarnings(mapping);
      const missingCodes = mapping.components
        .filter((component) => component.name === null)
        .map((component) => component.code);
      return macros.length || missingCodes.length
        ? [
            {
              foodId: mapping.foodId,
              name: mapping.food.name,
              macros,
              missingCodes,
            },
          ]
        : [];
    }),
  };
}

/** Every BLS row lists all components, so one row describes them. */
async function referenceNutrients(requested?: string[]) {
  const { rows } = await postgresConnection().query<{
    release: string;
    code: string;
    unit: string;
    label: string | null;
  }>(`
    SELECT b.release,n.key AS code,n.value->>'unit' AS unit,n.value->>'label' AS label
    FROM (SELECT release,nutrients FROM nutrition.bls_foods ORDER BY code LIMIT 1) b,
      jsonb_each(b.nutrients) n
  `);
  if (!rows.length) return { release: null, nutrients: [] };
  const known = new Map(rows.map((row) => [row.code, row]));
  const unknown = (requested ?? []).filter((code) => !known.has(code));
  if (unknown.length)
    throw new HttpError(
      400,
      `Unknown nutrient codes: ${unknown.join(", ")}. Use BLS component codes such as FE, MG or VITB12.`,
    );
  return {
    release: rows[0].release,
    nutrients: [...new Set(requested ?? Object.keys(defaultNutrients))].flatMap(
      (code) => {
        const row = known.get(code);
        if (!row) return [];
        // Labels read "FE Eisen [mg/100g]".
        const label = row.label
          ?.replace(/^\S+\s+/, "")
          .replace(/\s*\[[^\]]*\]\s*$/, "");
        const name = defaultNutrients[code] ?? (label || code);
        return [{ code, name, unit: row.unit }];
      },
    ),
  };
}

export async function readNutrients(
  user: string,
  start: string,
  end: string,
  options: {
    nutrients?: string[];
    sourceLimit: number;
    unmappedLimit: number;
  },
) {
  const { release, nutrients } = await referenceNutrients(options.nutrients);
  const days = await nutritionDays(user, start, end);
  const foodIds = new Set(
    days.flatMap((day) => day.entries.flatMap((entry) => entry.foodId ?? [])),
  );
  const mappings = await readMappings(
    user,
    [...foodIds],
    nutrients.map((nutrient) => nutrient.code),
  );
  const { unmapped, ...result } = computeNutrients(
    days,
    mappings,
    nutrients,
    options.sourceLimit,
  );
  return {
    start,
    end,
    // Null until an operator has imported the BLS reference data.
    referenceRelease: release,
    ...result,
    unmapped: unmapped.slice(0, options.unmappedLimit),
    unmappedCount: unmapped.length,
  };
}
