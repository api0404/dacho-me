// Every sentence of the Nutrients view, filled with calculated values.
import type { NutrientId } from "./nutrient-references.js";

export type Status = "above" | "near" | "ok" | "low" | "close";

type Facts = {
  /** Up to two foods, the biggest first. */
  sources: { name: string; percent: number | null }[];
  percentOfLimit: number;
  percentOfGoal: number;
  noFish: boolean;
};

// "Oats (rolled)" and "Bread – whole grain" read better without the addition.
export const shortName = (name: string) =>
  name.split(" (")[0].split(" – ")[0].trim() || name;

function mostFrom({ sources }: Facts) {
  const names = sources.map((source) => shortName(source.name));
  return names.length ? `Most from ${names.join(" and ")}.` : "";
}
function topSource({ sources: [source], noFish }: Facts) {
  const percent =
    source && source.percent !== null
      ? ` (${Math.round(source.percent)}%)`
      : "";
  return [
    source && `Top source: ${shortName(source.name)}${percent}.`,
    noFish && "No fish logged.",
  ]
    .filter(Boolean)
    .join(" ");
}

const texts: Record<Status, (facts: Facts) => string> = {
  low: topSource,
  close: topSource,
  near: (facts) =>
    `${facts.percentOfLimit}% of the limit. ${mostFrom(facts)}`.trim(),
  above: (facts) =>
    `${facts.percentOfGoal}% of the guideline. ${mostFrom(facts)}`.trim(),
  ok: mostFrom,
};
export const statusText = (status: Status, facts: Facts) =>
  texts[status](facts);

export const nutrientFacts: Record<NutrientId, string> = {
  FIBT: "Found in whole grains, legumes, fruit and vegetables.",
  EPADHA:
    "These two come almost only from oily fish such as salmon, herring and mackerel.",
  VITAA: "Eggs, dairy, liver and orange vegetables such as carrots.",
  VITD: "Few foods contain much of it. Skin also makes it in summer sun, which is not counted here.",
  VITE: "Plant oils, nuts and seeds contain the most.",
  VITK: "Leafy greens such as spinach and kale contain the most.",
  THIA: "Pork, whole grains and legumes are rich in it.",
  RIBF: "Milk, yogurt and cheese are rich in it.",
  NIAEQ: "Found in meat, fish and most protein-rich foods.",
  PANTAC: "Present in almost every food.",
  VITB6: "Meat, potatoes, bananas and whole grains.",
  BIOT: "Eggs, nuts and oats contain the most.",
  FOL: "Leafy greens, legumes and oranges.",
  VITB12: "Comes almost only from animal foods.",
  VITC: "Fruit and vegetables. The body stores only little.",
  K: "Fruit, vegetables and potatoes.",
  CA: "Dairy, kale, broccoli and calcium-rich mineral water.",
  MG: "Whole grains, nuts, legumes and cocoa.",
  P: "In nearly every protein-rich food.",
  FE: "Iron from meat is absorbed better. Vitamin C helps with iron from plants.",
  ZN: "Beef, cheese, whole grains and legumes.",
  ID: "Iodized salt, fish and dairy.",
  CU: "Nuts, cocoa and whole grains.",
  MN: "Whole grains, nuts and berries.",
  MO: "Legumes and grains.",
  CR: "Whole grains, meat, fruit and vegetables.",
  NA: "Mostly salt. What was added while cooking is an estimate.",
};

/** Listed without a verdict in every profile. */
export const unratedText = {
  selenium: "Missing in the food reference",
  fluoride: (coverage: number | null) =>
    coverage === null
      ? "Tap water is missing"
      : `Only ${Math.round(coverage)}% has values, tap water is missing`,
  chloride: "Follows sodium, it is mostly salt",
  noTarget: "No target in this profile",
  noData: "Not enough data in this period",
  sum: "Rated together, see epaDha",
  noProfile:
    "Not rated. Date of birth and sex are missing, they can be added in dacho.me under Settings, Account.",
  noGroup: "Not rated. The chosen source has no group for this age.",
};
