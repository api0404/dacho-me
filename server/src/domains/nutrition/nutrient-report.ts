import { accountToday } from "../../shared/account-calendar.js";
import { readFoodNutrients } from "./food-nutrients.js";
import {
  assessedCodes,
  assessNutrients,
  codesOf,
  describeProfile,
  storedProfile,
  unitFactor,
} from "./nutrient-assessment.js";
import { unratedText } from "./nutrient-text.js";
import {
  computeNutrients,
  precise,
  referenceNutrients,
  type Nutrient,
} from "./nutrients.js";
import { nutritionDays } from "./queries.js";

type Assessed = ReturnType<typeof assessNutrients>["items"][number];
const epaDhaCodes = codesOf("EPADHA");

/** The verdict in the unit that the caller already sees for the nutrient. */
function verdict(item: Assessed, unit: string) {
  const factor = unitFactor(item.unit, unit);
  const convert = (value: number | null) =>
    value === null ? null : precise(value * factor);
  return {
    averagePerDay: convert(item.amount),
    coveragePercent: item.coveragePercent,
    target: convert(item.target),
    upperLimit: convert(item.limit),
    guideline: convert(item.guideline),
    percentOfTarget:
      item.amount !== null && item.target
        ? Math.round((item.amount / item.target) * 100)
        : null,
    status: item.status,
    reason: item.reason,
  };
}
const unrated = (reason: string) => ({
  averagePerDay: null,
  coveragePercent: null,
  target: null,
  upperLimit: null,
  guideline: null,
  percentOfTarget: null,
  status: null,
  reason,
});

/** The logged nutrients of a range, with the verdicts of the Nutrients view. */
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
  const [{ release, nutrients }, assessable, days, stored, today] =
    await Promise.all([
      referenceNutrients(options.nutrients),
      referenceNutrients(assessedCodes, true),
      nutritionDays(user, start, end),
      storedProfile(user),
      accountToday(user),
    ]);
  const foodIds = new Set(
    days.flatMap((day) => day.entries.flatMap((entry) => entry.foodId ?? [])),
  );
  const foods = await readFoodNutrients(
    user,
    [...foodIds],
    [...nutrients, ...assessable.nutrients].map((nutrient) => nutrient.code),
  );
  const { unmapped, ...result } = computeNutrients(
    days,
    foods,
    nutrients,
    options.sourceLimit,
  );

  const profile = describeProfile(stored, today);
  const { group } = profile;
  const assessed = assessNutrients(
    days,
    foods,
    new Map(assessable.nutrients.map((item) => [item.code, item])),
    stored,
    today,
  );
  const byId = new Map<string, Assessed>(
    assessed.items.map((item) => [item.id, item]),
  );
  const assessmentOf = ({ code, unit }: Nutrient) => {
    if (!group) return null;
    const item = byId.get(code);
    if (item) return verdict(item, unit);
    if (code === "FD") return unrated(assessed.fluorideReason);
    if (code === "CLD") return unrated(unratedText.chloride);
    return unrated(
      epaDhaCodes.includes(code) ? unratedText.sum : unratedText.noTarget,
    );
  };
  const sum = byId.get("EPADHA")!;
  return {
    start,
    end,
    // Null until an operator has imported the BLS reference data.
    referenceRelease: release,
    ...result,
    nutrients: result.nutrients.map((item) => ({
      ...item,
      assessment: assessmentOf(item),
    })),
    epaDha: release && {
      name: sum.name,
      unit: sum.unit,
      averagePerDay: sum.amount === null ? null : precise(sum.amount),
      coveragePercent: sum.coveragePercent,
      assessment: group && verdict(sum, sum.unit),
    },
    assessment: {
      source: profile.sourceName,
      ageGroup: group,
      completeDays: assessed.completeDays.length,
      covered: group && assessed.covered,
      rated: group && assessed.rated,
      note: group
        ? null
        : stored.birthDate && stored.sex
          ? unratedText.noGroup
          : unratedText.noProfile,
    },
    unmapped: unmapped.slice(0, options.unmappedLimit),
    unmappedCount: unmapped.length,
  };
}
