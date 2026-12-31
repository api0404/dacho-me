import type { PaletteModule } from "../../shared/palette.ts";

export const nutritionPalette: PaletteModule = {
  title: "Nutrition",
  href: "/nutrition",
  icon: "nutrition",
  keywords: [
    "Ernährung",
    "Essen",
    "Kalorien",
    "Calories",
    "Makros",
    "Macros",
    "Protein",
    "Eiweiß",
    "Was soll ich essen",
    "What should I eat",
  ],
  sections: [
    {
      title: "Meals",
      href: "/nutrition#meals",
      keywords: ["Mahlzeiten", "Gerichte", "Rezepte", "Recipes"],
    },
    {
      title: "History",
      href: "/nutrition#history",
      keywords: ["Verlauf", "Ernährungsverlauf"],
    },
    {
      title: "Nutrients",
      href: "/nutrition#nutrients",
      keywords: [
        "Nährstoffe",
        "Mikronährstoffe",
        "Vitamine",
        "Vitamins",
        "Mineralstoffe",
        "Minerals",
        "Omega-3",
      ],
    },
    {
      title: "Foods",
      href: "/nutrition#foods",
      keywords: ["Lebensmittel", "Katalog", "Catalog", "Produkte", "Products"],
    },
  ],
  dayHref: (day) => "/nutrition?date=" + day + "#today",
};
