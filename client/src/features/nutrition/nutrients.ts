import { formatNumber } from "../../shared/format.ts";

export type NutrientStatus = "above" | "near" | "ok" | "low" | "close";
export interface AgeGroup {
  from: number;
  to: number | null;
}
export type Sex = "male" | "female";
export interface ProfileSource {
  id: "dge" | "efsa" | "nasem";
  name: string;
  groups: number[];
}
export interface NutrientProfile {
  source: ProfileSource["id"];
  sourceName: string;
  birthDate: string | null;
  sex: Sex | null;
  group: AgeGroup | null;
}
export interface Nutrient {
  id: string;
  name: string;
  unit: string;
  amount: number | null;
  coveragePercent: number | null;
  target: number | null;
  limit: number | null;
  guideline: number | null;
  status: NutrientStatus | null;
  rated: boolean;
  note: string | null;
  limitNote: string | null;
  url: string | null;
  limitUrl: string | null;
  limitSource: string | null;
  text: string;
  fact: string;
  weeks: { start: string; end: string; days: number; amount: number | null }[];
  sources: { foodId: string; name: string; percent: number | null }[];
  otherPercent: number | null;
}
export interface Portion {
  code: string;
  name: string;
  label: string;
  adds: Record<string, number>;
}
export interface NutrientView {
  period: number;
  start: string;
  end: string;
  referenceRelease: string | null;
  profile: NutrientProfile;
  completeDays: number;
  loggedDays: number;
  linkedFoods: number;
  rated: number;
  covered: number;
  nutrients: Nutrient[];
  unrated: { id: string | null; name: string; reason: string }[];
  portions: Portion[];
}

export const targetSettingsHref = "/more?settings=preferences#nutrient-targets";
export const personalDetailsHref = "/more?settings=account#personal-details";
export const statusLabels: Record<NutrientStatus, string> = {
  above: "Above guideline",
  near: "Near upper limit",
  low: "Low",
  close: "Just below",
  ok: "Covered",
};
const order: NutrientStatus[] = ["low", "close", "near", "above"];

export const nutrientAmount = (value: number | null) =>
  formatNumber(value, value !== null && value < 20 ? 1 : 0);
/** Foods without a value can only add to the amount. */
export const amountText = (item: Nutrient) =>
  (item.amount !== null && (item.coveragePercent ?? 0) < 95 ? "≥ " : "") +
  nutrientAmount(item.amount);
export const amountWithUnit = (item: Nutrient) =>
  item.amount === null ? "No value" : `${amountText(item)} ${item.unit}`;

export const goalOf = (item: Nutrient) => item.guideline ?? item.target;
const ratio = (item: Nutrient) => {
  const goal = goalOf(item);
  return goal && item.amount !== null ? item.amount / goal : 0;
};
export const percentOfGoal = (item: Nutrient) => Math.round(ratio(item) * 100);

export const needsAttention = (items: Nutrient[]) =>
  items
    .filter((item) => item.status && item.status !== "ok")
    .sort(
      (a, b) =>
        order.indexOf(a.status!) - order.indexOf(b.status!) ||
        ratio(a) - ratio(b),
    );
/** The one closest to its goal first. A guideline is reached from below. */
export const covered = (items: Nutrient[]) =>
  items
    .filter((item) => item.status === "ok")
    .sort((a, b) => Math.abs(ratio(a) - 1) - Math.abs(ratio(b) - 1));

const share = (value: number, scale: number) =>
  Math.min(100, Math.max(0, (value / scale) * 100));

/** The bar of a row in the list: how far it is filled and where the mark is. */
export function listBar(item: Nutrient) {
  const amount = item.amount ?? 0;
  if (item.status === "near" && item.limit !== null) {
    const scale = Math.max(item.limit * 1.2, amount * 1.04);
    return { fill: share(amount, scale), mark: share(item.limit, scale) };
  }
  const goal = goalOf(item);
  if (!goal) return null;
  if (item.status === "ok")
    return { fill: Math.min(100, ratio(item) * 40), mark: 40 };
  const scale =
    item.status === "above" ? Math.max(goal * 1.2, amount * 1.04) : goal;
  return { fill: share(amount, scale), mark: share(goal, scale) };
}

export function detailBar(item: Nutrient) {
  const amount = item.amount ?? 0,
    goal = goalOf(item);
  const showLimit =
    item.limit !== null && (item.status === "near" || amount > item.limit / 2);
  if (!goal && !showLimit) return null;
  const scale = showLimit
    ? Math.max(item.limit! * 1.12, amount * 1.04)
    : Math.max(goal!, amount) * (amount > goal! ? 1.06 : 1);
  return {
    fill: share(amount, scale),
    goal: goal === null ? null : share(goal, scale),
    limit: showLimit ? share(item.limit!, scale) : null,
  };
}

/** Five blocks of seven days, with the line that matters for this nutrient. */
export function weekChart(item: Nutrient) {
  const kind =
    item.status === "near"
      ? "limit"
      : item.guideline !== null
        ? "guideline"
        : item.target !== null
          ? "target"
          : null;
  const line = kind ? item[kind] : null;
  const scale =
    Math.max(line ?? 0, ...item.weeks.map((week) => week.amount ?? 0)) * 1.08 ||
    1;
  return {
    kind,
    line,
    linePosition: line === null ? null : share(line, scale),
    bars: item.weeks.map((week) => ({
      ...week,
      height: week.amount === null ? null : share(week.amount, scale),
    })),
  };
}

export const plannedNutrients = ["VITD", "EPADHA"];
/** What extra portions a week would add to an average day. */
export function planResult(
  item: Nutrient,
  portions: Portion[],
  counts: Record<string, number>,
) {
  const base = item.amount ?? 0;
  const extra = portions.reduce(
    (sum, portion) =>
      sum + ((portion.adds[item.id] ?? 0) * (counts[portion.code] ?? 0)) / 7,
    0,
  );
  const goal = goalOf(item);
  const scale = Math.max(goal ?? 0, base + extra) || 1;
  return {
    total: base + extra,
    goal,
    baseWidth: share(base, scale),
    extraWidth: share(extra, scale),
    mark: goal === null ? null : share(goal, scale),
  };
}

// The server decides the group of the saved profile. Settings uses the same
// rule to show the group of another source before it is saved.
export function ageOn(birthDate: string, day: string) {
  const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return day.slice(5) < birthDate.slice(5) ? years - 1 : years;
}
export function ageGroup(groups: number[], age: number): AgeGroup | null {
  const index = groups.reduce(
    (last, from, position) => (from <= age ? position : last),
    -1,
  );
  if (age < 15 || index < 0) return null;
  const next = groups[index + 1];
  return { from: groups[index], to: next === undefined ? null : next - 1 };
}
export const groupLabel = ({ from, to }: AgeGroup) =>
  to === null ? `${from} and over` : `${from} to ${to}`;

/** The nutrient of a link such as #nutrients:VITD. */
export const nutrientInHash = (hash: string) =>
  /^#?nutrients:([A-Z0-9]+)$/.exec(hash)?.[1];
export const nutrientHref = (id: string) => "/nutrition#nutrients:" + id;
