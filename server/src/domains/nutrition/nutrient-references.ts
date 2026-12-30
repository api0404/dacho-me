// Reference values for healthy people aged 15 and over. Pregnancy and
// breastfeeding are not covered. Every value was read from the page in `url`
// or `limitUrl` on the date in `checked`; change both together.

export const referenceVersion = "2026-12-30";

export const referenceSources = ["dge", "efsa", "nasem"] as const;
export type ReferenceSource = (typeof referenceSources)[number];
import type { Sex } from "../identity/personal-details.js";

/** One value for every age from 15, or values by the age they start at. */
type ByAge = number | Record<number, number | null>;
type Values = ByAge | Record<Sex, ByAge>;

export type Reference = {
  unit: "g" | "mg" | "µg";
  /** Recommended intake or adequate intake. */
  target?: Values;
  /** Target per megajoule eaten, for sources that scale it with energy. */
  targetPerMj?: Values;
  /** Highest safe daily intake over a long time, from all food. */
  limit?: Values;
  /** An amount to stay below. */
  guideline?: Values;
  note?: string;
  limitNote?: string;
  url: string;
  limitUrl?: string;
};

export type NutrientId =
  | "FIBT"
  | "EPADHA"
  | "VITAA"
  | "VITD"
  | "VITE"
  | "VITK"
  | "THIA"
  | "RIBF"
  | "NIAEQ"
  | "PANTAC"
  | "VITB6"
  | "BIOT"
  | "FOL"
  | "VITB12"
  | "VITC"
  | "K"
  | "CA"
  | "MG"
  | "P"
  | "FE"
  | "ZN"
  | "ID"
  | "CU"
  | "MN"
  | "MO"
  | "CR"
  | "NA";

const dge = (page: string) =>
  `https://www.dge.de/wissenschaft/referenzwerte/${page}/`;
const efsa =
  "https://www.efsa.europa.eu/sites/default/files/assets/DRV_Summary_tables_jan_17.pdf";
const efsaLimits =
  "https://www.efsa.europa.eu/sites/default/files/2024-05/ul-summary-report.pdf";
// Health Canada publishes the joint US and Canadian tables. The NASEM pages
// themselves refuse automated requests and were not read.
const dri = (table: "vitamins" | "elements" | "macronutrients") =>
  `https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-${table}.html`;

const safeLevel = "EFSA calls this a safe level of intake, not an upper limit.";

// EFSA groups end at 17 and start again at 18. DGE and ÖGE publish no upper
// limits of their own and refer to EFSA. Limits that only cover supplements or
// added forms are left out: magnesium, folic acid, niacin and preformed
// vitamin A.
const europeanLimits: Partial<
  Record<NutrientId, Pick<Reference, "limit" | "limitUrl" | "limitNote">>
> = {
  VITD: { limit: 100, limitUrl: efsaLimits },
  VITE: { limit: { 15: 260, 18: 300 }, limitUrl: efsaLimits },
  VITB6: { limit: { 15: 10.7, 18: 12 }, limitUrl: efsaLimits },
  CA: { limit: { 15: null, 18: 2500 }, limitUrl: efsaLimits },
  FE: {
    limit: { 15: 35, 18: 40 },
    limitUrl: efsaLimits,
    limitNote: safeLevel,
  },
  ZN: { limit: { 15: 22, 18: 25 }, limitUrl: efsaLimits },
  ID: { limit: { 15: 500, 18: 600 }, limitUrl: efsaLimits },
  CU: { limit: { 15: 4, 18: 5 }, limitUrl: efsaLimits },
  MN: { limit: { 15: 7, 18: 8 }, limitUrl: efsaLimits, limitNote: safeLevel },
  MO: { limit: { 15: 500, 18: 600 }, limitUrl: efsaLimits },
};

const european = (values: Partial<Record<NutrientId, Reference>>) =>
  Object.fromEntries(
    Object.entries(values).map(([id, value]) => [
      id,
      { ...value, ...europeanLimits[id as NutrientId] },
    ]),
  ) as Partial<Record<NutrientId, Reference>>;

export const references: Record<
  ReferenceSource,
  {
    name: string;
    /** The ages at which a new group starts. */
    groups: readonly number[];
    checked: string;
    values: Partial<Record<NutrientId, Reference>>;
  }
> = {
  dge: {
    name: "DGE/ÖGE",
    groups: [15, 19, 25, 51, 65],
    checked: referenceVersion,
    values: european({
      FIBT: {
        unit: "g",
        target: { 15: null, 19: 30 },
        url: dge("ballaststoffe"),
      },
      EPADHA: {
        unit: "mg",
        target: 250,
        note: "Value from EFSA. DGE and ÖGE set none.",
        url: efsa,
      },
      VITAA: {
        unit: "µg",
        target: {
          male: { 15: 950, 19: 850, 65: 800 },
          female: { 15: 800, 19: 700 },
        },
        url: dge("vitamin-a"),
      },
      VITD: {
        unit: "µg",
        target: 20,
        note: "Applies without sun on the skin.",
        url: dge("vitamin-d"),
      },
      VITE: { unit: "mg", target: 8, url: dge("vitamin-e") },
      VITK: {
        unit: "µg",
        target: { male: { 15: 70, 51: 80 }, female: { 15: 60, 51: 65 } },
        url: dge("vitamin-k"),
      },
      THIA: {
        unit: "mg",
        target: {
          male: { 15: 1.4, 19: 1.3, 25: 1.2, 65: 1.1 },
          female: { 15: 1.1, 19: 1 },
        },
        url: dge("thiamin-vitamin-b1"),
      },
      RIBF: {
        unit: "mg",
        target: {
          male: { 15: 1.6, 19: 1.4, 51: 1.3 },
          female: { 15: 1.2, 19: 1.1, 51: 1 },
        },
        url: dge("riboflavin-vitamin-b2"),
      },
      NIAEQ: {
        unit: "mg",
        target: {
          male: { 15: 17, 19: 16, 25: 15, 65: 14 },
          female: { 15: 13, 25: 12, 51: 11 },
        },
        url: dge("niacin"),
      },
      PANTAC: { unit: "mg", target: 5, url: dge("pantothensaeure") },
      VITB6: {
        unit: "mg",
        target: { male: 1.6, female: 1.4 },
        url: dge("vitamin-b6"),
      },
      BIOT: { unit: "µg", target: 40, url: dge("biotin") },
      FOL: { unit: "µg", target: 300, url: dge("folat") },
      VITB12: { unit: "µg", target: 4, url: dge("vitamin-b12") },
      VITC: {
        unit: "mg",
        target: { male: { 15: 105, 19: 110 }, female: { 15: 90, 19: 95 } },
        note: "Higher for people who smoke.",
        url: dge("vitamin-c"),
      },
      K: { unit: "mg", target: 4000, url: dge("kalium") },
      CA: { unit: "mg", target: { 15: 1200, 19: 1000 }, url: dge("calcium") },
      MG: {
        unit: "mg",
        target: { male: { 15: 330, 19: 350 }, female: { 15: 260, 19: 300 } },
        url: dge("magnesium"),
      },
      P: { unit: "mg", target: { 15: 660, 19: 550 }, url: dge("phosphor") },
      FE: {
        unit: "mg",
        target: { male: 11, female: { 15: 16, 51: 14 } },
        note: "For women 16 mg before and 14 mg after menopause. The change is assumed at 51.",
        url: dge("eisen"),
      },
      ZN: {
        unit: "mg",
        target: { male: 14, female: { 15: 11, 19: 8 } },
        note: "Adults need between 11 and 16 mg (men) or 7 and 10 mg (women), depending on whole grains and legumes. This is the middle value.",
        url: dge("zink"),
      },
      ID: { unit: "µg", target: 150, url: dge("jod") },
      CU: {
        unit: "mg",
        target: 1,
        note: "Lower end of the range from 1 to 1.5 mg.",
        url: dge("kupfer-mangan-chrom-molybdaen"),
      },
      MN: {
        unit: "mg",
        target: 2,
        note: "Lower end of the range from 2 to 5 mg.",
        url: dge("kupfer-mangan-chrom-molybdaen"),
      },
      MO: {
        unit: "µg",
        target: 50,
        note: "Lower end of the range from 50 to 100 µg.",
        url: dge("kupfer-mangan-chrom-molybdaen"),
      },
      CR: {
        unit: "µg",
        target: 30,
        note: "Lower end of the range from 30 to 100 µg.",
        url: dge("kupfer-mangan-chrom-molybdaen"),
      },
      NA: {
        unit: "mg",
        guideline: 2400,
        note: "From at most 6 g of salt a day.",
        url: "https://www.dge.de/gesunde-ernaehrung/faq/speisesalz/",
      },
    }),
  },
  efsa: {
    name: "EFSA",
    groups: [15, 18, 25],
    checked: referenceVersion,
    values: european({
      FIBT: { unit: "g", target: { 15: 21, 18: 25 }, url: efsa },
      EPADHA: { unit: "mg", target: 250, url: efsa },
      VITAA: { unit: "µg", target: { male: 750, female: 650 }, url: efsa },
      VITD: {
        unit: "µg",
        target: 15,
        note: "Applies without sun on the skin.",
        url: efsa,
      },
      VITE: { unit: "mg", target: { male: 13, female: 11 }, url: efsa },
      VITK: { unit: "µg", target: { 15: 65, 18: 70 }, url: efsa },
      THIA: {
        unit: "mg",
        targetPerMj: 0.1,
        note: "Scales with your calories.",
        url: efsa,
      },
      RIBF: { unit: "mg", target: 1.6, url: efsa },
      NIAEQ: {
        unit: "mg",
        targetPerMj: 1.6,
        note: "Scales with your calories.",
        url: efsa,
      },
      PANTAC: { unit: "mg", target: 5, url: efsa },
      VITB6: { unit: "mg", target: { male: 1.7, female: 1.6 }, url: efsa },
      BIOT: { unit: "µg", target: { 15: 35, 18: 40 }, url: efsa },
      FOL: { unit: "µg", target: 330, url: efsa },
      VITB12: { unit: "µg", target: 4, url: efsa },
      VITC: {
        unit: "mg",
        target: { male: { 15: 100, 18: 110 }, female: { 15: 90, 18: 95 } },
        url: efsa,
      },
      K: { unit: "mg", target: 3500, url: efsa },
      CA: {
        unit: "mg",
        target: { 15: 1150, 18: 1000, 25: 950 },
        url: efsa,
      },
      MG: {
        unit: "mg",
        target: { male: { 15: 300, 18: 350 }, female: { 15: 250, 18: 300 } },
        url: efsa,
      },
      P: { unit: "mg", target: { 15: 640, 18: 550 }, url: efsa },
      FE: {
        unit: "mg",
        target: { male: 11, female: { 15: 13, 18: 16, 51: 11 } },
        note: "For women 16 mg before and 11 mg after menopause. The change is assumed at 51.",
        url: efsa,
      },
      ZN: {
        unit: "mg",
        target: {
          male: { 15: 14.2, 18: 16.3 },
          female: { 15: 11.9, 18: 12.7 },
        },
        note: "Upper end of the range for adults, 9.4 to 16.3 mg (men) or 7.5 to 12.7 mg (women). It rises with whole grains and legumes.",
        url: efsa,
      },
      ID: { unit: "µg", target: { 15: 130, 18: 150 }, url: efsa },
      CU: {
        unit: "mg",
        target: { male: { 15: 1.3, 18: 1.6 }, female: { 15: 1.1, 18: 1.3 } },
        url: efsa,
      },
      MN: { unit: "mg", target: 3, url: efsa },
      MO: { unit: "µg", target: 65, url: efsa },
      NA: {
        unit: "mg",
        guideline: 2000,
        note: "EFSA calls this a safe and adequate intake.",
        url: "https://multimedia.efsa.europa.eu/drvs/index.htm",
      },
    }),
  },
  nasem: {
    name: "NASEM",
    groups: [14, 19, 31, 51, 71],
    checked: referenceVersion,
    values: {
      FIBT: {
        unit: "g",
        target: {
          male: { 14: 38, 51: 30 },
          female: { 14: 26, 19: 25, 51: 21 },
        },
        url: dri("macronutrients"),
      },
      VITAA: {
        unit: "µg",
        target: { male: 900, female: 700 },
        url: dri("vitamins"),
      },
      VITD: {
        unit: "µg",
        target: { 14: 15, 71: 20 },
        limit: 100,
        note: "Applies with little sun on the skin.",
        url: dri("vitamins"),
      },
      VITE: { unit: "mg", target: 15, url: dri("vitamins") },
      VITK: {
        unit: "µg",
        target: { male: { 14: 75, 19: 120 }, female: { 14: 75, 19: 90 } },
        url: dri("vitamins"),
      },
      THIA: {
        unit: "mg",
        target: { male: 1.2, female: { 14: 1, 19: 1.1 } },
        url: dri("vitamins"),
      },
      RIBF: {
        unit: "mg",
        target: { male: 1.3, female: { 14: 1, 19: 1.1 } },
        url: dri("vitamins"),
      },
      NIAEQ: {
        unit: "mg",
        target: { male: 16, female: 14 },
        url: dri("vitamins"),
      },
      PANTAC: { unit: "mg", target: 5, url: dri("vitamins") },
      VITB6: {
        unit: "mg",
        target: {
          male: { 14: 1.3, 51: 1.7 },
          female: { 14: 1.2, 19: 1.3, 51: 1.5 },
        },
        limit: { 14: 80, 19: 100 },
        url: dri("vitamins"),
      },
      BIOT: { unit: "µg", target: { 14: 25, 19: 30 }, url: dri("vitamins") },
      FOL: { unit: "µg", target: 400, url: dri("vitamins") },
      VITB12: { unit: "µg", target: 2.4, url: dri("vitamins") },
      VITC: {
        unit: "mg",
        target: { male: { 14: 75, 19: 90 }, female: { 14: 65, 19: 75 } },
        limit: { 14: 1800, 19: 2000 },
        url: dri("vitamins"),
      },
      K: {
        unit: "mg",
        target: {
          male: { 14: 3000, 19: 3400 },
          female: { 14: 2300, 19: 2600 },
        },
        url: dri("elements"),
      },
      CA: {
        unit: "mg",
        target: { 14: 1300, 19: 1000, 71: 1200 },
        limit: { 14: 3000, 19: 2500, 51: 2000 },
        url: dri("elements"),
      },
      MG: {
        unit: "mg",
        target: {
          male: { 14: 410, 19: 400, 31: 420 },
          female: { 14: 360, 19: 310, 31: 320 },
        },
        url: dri("elements"),
      },
      P: {
        unit: "mg",
        target: { 14: 1250, 19: 700 },
        limit: { 14: 4000, 71: 3000 },
        url: dri("elements"),
      },
      FE: {
        unit: "mg",
        target: { male: { 14: 11, 19: 8 }, female: { 14: 15, 19: 18, 51: 8 } },
        limit: 45,
        url: dri("elements"),
      },
      ZN: {
        unit: "mg",
        target: { male: 11, female: { 14: 9, 19: 8 } },
        limit: { 14: 34, 19: 40 },
        url: dri("elements"),
      },
      ID: {
        unit: "µg",
        target: 150,
        limit: { 14: 900, 19: 1100 },
        url: dri("elements"),
      },
      CU: {
        unit: "mg",
        target: { 14: 0.89, 19: 0.9 },
        limit: { 14: 8, 19: 10 },
        url: dri("elements"),
      },
      MN: {
        unit: "mg",
        target: { male: { 14: 2.2, 19: 2.3 }, female: { 14: 1.6, 19: 1.8 } },
        limit: { 14: 9, 19: 11 },
        url: dri("elements"),
      },
      MO: {
        unit: "µg",
        target: { 14: 43, 19: 45 },
        limit: { 14: 1700, 19: 2000 },
        url: dri("elements"),
      },
      CR: {
        unit: "µg",
        target: {
          male: { 14: 35, 51: 30 },
          female: { 14: 24, 19: 25, 51: 20 },
        },
        url: dri("elements"),
      },
      NA: {
        unit: "mg",
        guideline: 2300,
        note: "Above this, eating less lowers the risk of chronic disease.",
        url: dri("elements"),
      },
    },
  },
};
