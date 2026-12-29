import type { PaletteModule } from "../../shared/palette.ts";

export const nutritionPalette: PaletteModule = {
  title: "Nutrition",
  href: "/nutrition",
  icon: "nutrition",
  keywords: [
    "Ernährung",
    "Essen",
    "Mahlzeiten",
    "Meals",
    "Kalorien",
    "Calories",
    "Makros",
    "Macros",
    "Protein",
    "Eiweiß",
  ],
  sections: [
    {
      title: "History",
      href: "/nutrition#history",
      keywords: ["Verlauf", "Ernährungsverlauf"],
    },
    {
      title: "Foods",
      href: "/nutrition#foods",
      keywords: ["Lebensmittel", "Katalog", "Catalog", "Produkte", "Products"],
    },
  ],
  dayHref: (day) => "/nutrition?date=" + day + "#today",
};
