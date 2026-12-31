// The only place that compares amounts with reference values. The Nutrients
// view and the assistant tool both read their verdicts from here.
import { accountToday } from "../../shared/account-calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { personalDetails, type Sex } from "../identity/personal-details.js";
import { changeNutrition, nutritionDayComplete } from "./data.js";
import type { FoodNutrients } from "./food-nutrients.js";
import {
  references,
  referenceSources,
  type NutrientId,
  type Reference,
  type ReferenceSource,
} from "./nutrient-references.js";
import { unratedText, type Status } from "./nutrient-text.js";
import {
  computeNutrients,
  type Nutrient,
  type NutrientDay,
} from "./nutrients.js";

export type Profile = {
  source: ReferenceSource;
  birthDate: string | null;
  sex: Sex | null;
};
type Group = { from: number; to: number | null };

export function ageOn(birthDate: string, day: string) {
  const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
  // Someone born on 29 February turns a year older on 1 March of other years.
  return day.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

/** The group is always derived, so it changes by itself on a birthday. */
export function ageGroup(source: ReferenceSource, age: number): Group | null {
  const { groups } = references[source];
  if (age < 15) return null;
  const index = groups.findLastIndex((from) => from <= age);
  if (index < 0) return null;
  const next = groups[index + 1];
  return { from: groups[index], to: next === undefined ? null : next - 1 };
}

export function describeProfile(profile: Profile, today: string) {
  const age = profile.birthDate ? ageOn(profile.birthDate, today) : null;
  return {
    ...profile,
    sourceName: references[profile.source].name,
    // Without all details there is nothing to compare with.
    group: age === null || !profile.sex ? null : ageGroup(profile.source, age),
  };
}

export async function storedProfile(user: string): Promise<Profile> {
  const [details, stored] = await Promise.all([
    personalDetails(user),
    postgresConnection().query<Pick<Profile, "source">>(
      "SELECT source FROM nutrition.reference_profiles WHERE user_id=$1",
      [user],
    ),
  ]);
  return { source: stored.rows[0]?.source ?? "dge", ...details };
}

/** The groups let Settings preview a choice before it is saved. */
const sourceOptions = referenceSources.map((id) => ({
  id,
  name: references[id].name,
  groups: references[id].groups,
}));

export async function readProfile(user: string) {
  const [profile, today] = await Promise.all([
    storedProfile(user),
    accountToday(user),
  ]);
  return { ...describeProfile(profile, today), today, sources: sourceOptions };
}

export async function saveSource(user: string, value: unknown) {
  const source = referenceSources.find((id) => id === value);
  if (!source) throw new HttpError(400, "Choose a source for the targets.");
  await changeNutrition(user, (db) =>
    db.query(
      `INSERT INTO nutrition.reference_profiles (user_id,source) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET source=excluded.source`,
      [user, source],
    ),
  );
  return readProfile(user);
}

function valueFor(
  values: Reference["target"],
  sex: Sex,
  age: number,
): number | null {
  if (values === undefined) return null;
  const byAge =
    typeof values === "object" && "male" in values ? values[sex] : values;
  if (typeof byAge === "number") return byAge;
  const starts = Object.keys(byAge).map(Number);
  const from = Math.max(...starts.filter((start) => start <= age));
  return (byAge as Record<number, number | null>)[from] ?? null;
}

export type Goal = {
  target: number | null;
  limit: number | null;
  guideline: number | null;
};

export function goalFor(
  reference: Reference | undefined,
  sex: Sex,
  age: number,
  kcalPerDay: number | null,
): Goal {
  if (!reference) return { target: null, limit: null, guideline: null };
  const perMj = valueFor(reference.targetPerMj, sex, age);
  const scaled =
    perMj === null || !kcalPerDay ? null : (perMj * kcalPerDay * 4.184) / 1000;
  return {
    target: valueFor(reference.target, sex, age) ?? scaled,
    limit: valueFor(reference.limit, sex, age),
    guideline: valueFor(reference.guideline, sex, age),
  };
}

/** Null means that the data does not allow a verdict. */
export function judge(
  amount: number | null,
  coveragePercent: number | null,
  { target, limit, guideline }: Goal,
): Status | null {
  if (amount === null) return null;
  if (guideline !== null) {
    if (amount > guideline) return "above";
    // With gaps in the data the real amount may be higher.
    return (coveragePercent ?? 0) > 0 ? "ok" : null;
  }
  if (limit !== null && amount >= 0.8 * limit) return "near";
  if (target === null) return null;
  if (amount >= target) return "ok";
  if (!coveragePercent) return null;
  return amount / (coveragePercent / 100) < 0.8 * target ? "low" : "close";
}

const EPA = "F20:5CN3",
  DHA = "F22:6CN3";
const names: Record<NutrientId, string> = {
  FIBT: "Fiber",
  EPADHA: "Omega-3 (EPA + DHA)",
  VITAA: "Vitamin A",
  VITD: "Vitamin D",
  VITE: "Vitamin E",
  VITK: "Vitamin K",
  THIA: "Vitamin B1",
  RIBF: "Vitamin B2",
  NIAEQ: "Niacin (B3)",
  PANTAC: "Vitamin B5",
  VITB6: "Vitamin B6",
  BIOT: "Biotin",
  FOL: "Folate",
  VITB12: "Vitamin B12",
  VITC: "Vitamin C",
  K: "Potassium",
  CA: "Calcium",
  MG: "Magnesium",
  P: "Phosphorus",
  FE: "Iron",
  ZN: "Zinc",
  ID: "Iodine",
  CU: "Copper",
  MN: "Manganese",
  MO: "Molybdenum",
  CR: "Chromium",
  NA: "Sodium",
};
export const nutrientIds = Object.keys(names) as NutrientId[];
export const codesOf = (id: NutrientId) =>
  id === "EPADHA" ? [EPA, DHA] : [id];
export const unitOf = (id: NutrientId) =>
  Object.values(references).find((source) => source.values[id])!.values[id]!
    .unit;

const micrograms: Record<string, number> = { g: 1e6, mg: 1e3, µg: 1, μg: 1 };
/** The data decides about its unit: BLS lists B6 in µg, references in mg. */
export function unitFactor(from: string, to: string) {
  const factor = micrograms[from] / micrograms[to];
  if (!Number.isFinite(factor))
    throw new HttpError(500, "The food reference uses an unknown unit.");
  return factor;
}

type Amounts = {
  /** Per complete day, or null when no food has a value. */
  amount: number | null;
  coveragePercent: number | null;
  sources: { foodId: string; name: string; amount: number }[];
};

/** Averages over all given days. A sum is only as well known as its worst part. */
export function amounts(
  days: NutrientDay[],
  foods: Map<string, FoodNutrients>,
  known: Map<string, Nutrient>,
) {
  const { nutrients } = computeNutrients(
    days,
    foods,
    [...known.values()],
    Infinity,
  );
  const byCode = new Map(nutrients.map((item) => [item.code, item]));
  return (codes: string[], unit: string): Amounts => {
    const parts = codes.map((code) => byCode.get(code));
    const totals = parts.flatMap((part) =>
      part && part.total !== null
        ? [part.total * unitFactor(part.unit, unit)]
        : [],
    );
    const sources = new Map<string, Amounts["sources"][number]>();
    for (const part of parts)
      for (const { foodId, name, amount } of part?.topSources ?? []) {
        const source = sources.get(foodId) ?? { foodId, name, amount: 0 };
        source.amount += amount * unitFactor(part!.unit, unit);
        sources.set(foodId, source);
      }
    return {
      amount:
        totals.length && days.length
          ? totals.reduce((sum, value) => sum + value, 0) / days.length
          : null,
      coveragePercent: parts.some((part) => part?.coveragePercent == null)
        ? null
        : Math.min(...parts.map((part) => part!.coveragePercent!)),
      sources: [...sources.values()].sort(
        (a, b) => b.amount - a.amount || a.name.localeCompare(b.name),
      ),
    };
  };
}

/** Components that every assessment needs, with those shown without a verdict. */
export const assessedCodes = [
  ...new Set([...nutrientIds.flatMap(codesOf), "FD", "CLD"]),
];
export const isCompleteDay = (day: NutrientDay) =>
  day.entries.length > 0 && nutritionDayComplete(day.completeness);

export function assessNutrients(
  days: (NutrientDay & { totals: { kcal: number | null } })[],
  foods: Map<string, FoodNutrients>,
  known: Map<string, Nutrient>,
  profile: Pick<Profile, "source" | "birthDate" | "sex">,
  today: string,
) {
  const { source, sex, birthDate, group } = describeProfile(profile, today);
  // A running day counts as complete by default, so it is never included.
  const complete = days.filter((day) => day.day < today && isCompleteDay(day));
  const average = amounts(complete, foods, known);
  const kcal = complete.flatMap((day) => day.totals.kcal ?? []);
  const kcalPerDay = kcal.length
    ? kcal.reduce((sum, value) => sum + value, 0) / kcal.length
    : null;
  const items = nutrientIds.map((id) => {
    const unit = unitOf(id);
    const measured = average(codesOf(id), unit);
    const reference = group ? references[source].values[id] : undefined;
    const goal: Goal =
      group && sex && birthDate
        ? goalFor(reference, sex, ageOn(birthDate, today), kcalPerDay)
        : { target: null, limit: null, guideline: null };
    const status = judge(measured.amount, measured.coveragePercent, goal);
    const rated = goal.target !== null || goal.guideline !== null;
    return {
      id,
      name: names[id],
      unit,
      ...measured,
      ...goal,
      status,
      rated,
      // Without a group nothing is rated, which is explained once for all.
      reason:
        status || !group
          ? null
          : rated
            ? unratedText.noData
            : unratedText.noTarget,
      reference,
    };
  });
  return {
    completeDays: complete,
    items,
    rated: items.filter((item) => item.rated).length,
    covered: items.filter((item) => item.status === "ok").length,
    fluorideReason: unratedText.fluoride(average(["FD"], "µg").coveragePercent),
  };
}
