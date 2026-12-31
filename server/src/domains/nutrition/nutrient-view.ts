import { accountToday } from "../../shared/account-calendar.js";
import { shiftDay } from "../../shared/calendar.js";
import { postgresConnection } from "../../shared/postgres.js";
import { readValue } from "./components.js";
import { readFoodNutrients } from "./food-nutrients.js";
import {
  amounts,
  assessedCodes,
  assessNutrients,
  codesOf,
  describeProfile,
  isCompleteDay,
  storedProfile,
  unitFactor,
  unitOf,
} from "./nutrient-assessment.js";
import type { NutrientId } from "./nutrient-references.js";
import { nutrientFacts, statusText, unratedText } from "./nutrient-text.js";
import { referenceNutrients, type Nutrient } from "./nutrients.js";
import { nutritionDays } from "./queries.js";

// BLS puts fish and seafood in main group T and their dishes in Y6. Dishes in
// other groups were picked by name and by their EPA and DHA content in BLS 4.0.
const fishDishes = new Set(
  `Q730000 W278400 X013040 X070260 X070360 X208240 X295460 X328453 X328563
  X328663 X328763 X329263 X338443 X3A2010 X3A7030 X412463 X459033 X459143
  X459263 X459363 X459723 X4A1000 X572212 X5B1000 X693412 X702233 X740763
  X740833 X740862 X744163 X880532 X890933 X912363 X915113 X915233 X915333
  X922163 X9A3020 Y725153 Y7A1000 Y7A2020 Y9A1010`.split(/\s+/),
);
export const isFish = (code: string) =>
  code.startsWith("T") ||
  // Y687 are snails.
  (code.startsWith("Y6") && !code.startsWith("Y687")) ||
  // Fish and seafood salads.
  /^X1A[89]/.test(code) ||
  fishDishes.has(code);

const planned: NutrientId[] = ["VITD", "EPADHA"];
const portions = [
  { code: "T410100", name: "Salmon", label: "150 g raw", grams: 150 },
  { code: "T102100", name: "Herring", label: "150 g raw", grams: 150 },
  { code: "T107100", name: "Mackerel", label: "150 g raw", grams: 150 },
  { code: "E111100", name: "Eggs", label: "2 eggs, 110 g", grams: 110 },
];

/** What one portion adds, from the same reference as the logged food. */
async function planPortions(known: Map<string, Nutrient>) {
  const codes = planned.flatMap(codesOf);
  if (codes.some((code) => !known.has(code))) return [];
  const { rows } = await postgresConnection().query<{
    code: string;
    values: Record<string, { value: number | null; raw?: string | null }>;
  }>(
    `SELECT code,(SELECT jsonb_object_agg(n.key,n.value) FROM jsonb_each(nutrients) n
       WHERE n.key=ANY($2::text[])) AS values
     FROM nutrition.bls_foods WHERE code=ANY($1::text[])`,
    [portions.map((portion) => portion.code), codes],
  );
  const byCode = new Map(rows.map((row) => [row.code, row.values]));
  return portions.flatMap(({ code, name, label, grams }) => {
    const values = byCode.get(code);
    const adds = planned.map((id) => {
      const readings = codesOf(id).map((part) => {
        const reading = readValue(values?.[part]);
        return (
          reading &&
          (reading.amount *
            grams *
            unitFactor(known.get(part)!.unit, unitOf(id))) /
            100
        );
      });
      return [
        id,
        readings.includes(null)
          ? null
          : readings.reduce<number>((sum, value) => sum + value!, 0),
      ] as const;
    });
    // An unknown value would look like a portion that adds nothing.
    return adds.some(([, value]) => value === null)
      ? []
      : [{ code, name, label, adds: Object.fromEntries(adds) }];
  });
}

export const nutrientPeriods = [7, 30, 90] as const;
const weekCount = 5;

export async function readNutrientView(user: string, period: number) {
  const [today, stored, { release, nutrients }] = await Promise.all([
    accountToday(user),
    storedProfile(user),
    referenceNutrients(assessedCodes, true),
  ]);
  const profile = describeProfile(stored, today);
  // A running day counts as complete by default, so it is never included.
  const end = shiftDay(today, -1),
    start = shiftDay(end, 1 - period);
  const base = { period, start, end, referenceRelease: release, profile };
  const recorded = await nutritionDays(
    user,
    shiftDay(end, 1 - Math.max(period, weekCount * 7)),
    end,
  );
  const inPeriod = recorded.filter((day) => day.day >= start);
  const foodIds = recorded.flatMap((day) =>
    day.entries.flatMap((entry) => entry.foodId ?? []),
  );
  const known = new Map(nutrients.map((item) => [item.code, item]));
  const foods = await readFoodNutrients(
    user,
    [...new Set(foodIds)],
    [...known.keys()],
  );
  const assessed = assessNutrients(inPeriod, foods, known, stored, today);
  const complete = assessed.completeDays;
  const linked = new Set(
    complete.flatMap((day) =>
      day.entries.flatMap((entry) =>
        entry.foodId && foods.has(entry.foodId) ? entry.foodId : [],
      ),
    ),
  );
  const counts = {
    completeDays: complete.length,
    loggedDays: inPeriod.filter((day) => day.entries.length > 0).length,
    linkedFoods: linked.size,
    rated: assessed.rated,
    covered: assessed.covered,
  };
  if (!release || !complete.length || !linked.size)
    return { ...base, ...counts, nutrients: [], unrated: [], portions: [] };

  const weeks = Array.from({ length: weekCount }, (_, index) => {
    const last = shiftDay(end, -7 * (weekCount - 1 - index)),
      first = shiftDay(last, -6);
    const days = recorded.filter(
      (day) => day.day >= first && day.day <= last && isCompleteDay(day),
    );
    return {
      start: first,
      end: last,
      days: days.length,
      read: amounts(days, foods, known),
    };
  });
  const fishLogged = inPeriod.some((day) =>
    day.entries.some(
      (entry) =>
        entry.foodId &&
        foods
          .get(entry.foodId)
          ?.mapping?.components.some((component) => isFish(component.code)),
    ),
  );
  const items = assessed.items.map(
    ({ reference, sources, reason, ...item }) => {
      const { id, unit, amount, status } = item;
      const total = sources.reduce((sum, source) => sum + source.amount, 0);
      const shares = sources
        .filter((source) => source.amount > 0)
        .map(({ foodId, name, amount: part }) => ({
          foodId,
          name,
          percent: total > 0 ? (part / total) * 100 : null,
        }));
      const top = shares.slice(0, 5);
      const percentOf = (value: number | null) =>
        value && amount !== null ? Math.round((amount / value) * 100) : 0;
      return {
        ...item,
        reason,
        note: reference?.note ?? null,
        limitNote: reference?.limitNote ?? null,
        url: reference?.url ?? null,
        limitUrl: item.limit === null ? null : (reference?.limitUrl ?? null),
        // DGE and ÖGE use the limits of EFSA.
        limitSource:
          item.limit === null
            ? null
            : profile.source === "nasem"
              ? "NASEM"
              : "EFSA",
        text: status
          ? statusText(status, {
              sources: top.slice(0, 2),
              percentOfLimit: percentOf(item.limit),
              percentOfGoal: percentOf(item.guideline ?? item.target),
              noFish: planned.includes(id) && !fishLogged,
            })
          : "",
        fact: nutrientFacts[id],
        weeks: weeks.map((week) => ({
          start: week.start,
          end: week.end,
          days: week.days,
          amount: week.read(codesOf(id), unit).amount,
        })),
        sources: top,
        otherPercent:
          shares.length > top.length
            ? shares
                .slice(top.length)
                .reduce((sum, source) => sum + (source.percent ?? 0), 0)
            : null,
      };
    },
  );
  return {
    ...base,
    ...counts,
    nutrients: items,
    unrated: [
      { id: null, name: "Selenium", reason: unratedText.selenium },
      {
        id: null,
        name: "Fluoride",
        reason: assessed.fluorideReason,
      },
      { id: null, name: "Chloride", reason: unratedText.chloride },
      ...items.flatMap(({ id, name, reason }) =>
        reason ? [{ id, name, reason }] : [],
      ),
    ],
    portions: await planPortions(known),
  };
}
