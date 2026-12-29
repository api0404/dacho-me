import type { PaletteModule } from "../../shared/palette.ts";

export const analyticsPalette: PaletteModule = {
  title: "Analytics",
  href: "/more?view=analytics",
  icon: "analytics",
  grants: [
    "nutrition",
    "weight",
    "boostcamp",
    "places",
    "digital_activity",
    "journal",
  ],
  keywords: ["Analyse", "Auswertung", "Statistik", "Statistics", "Charts"],
  sections: [
    {
      title: "Time series",
      href: "/more?view=analytics#query",
      icon: "trend",
      keywords: ["Zeitreihe", "Trend"],
    },
    {
      title: "Correlation",
      href: "/more?view=analytics#correlate",
      keywords: ["Korrelation", "Zusammenhang"],
    },
    {
      title: "Discover",
      href: "/more?view=analytics#discover",
      keywords: ["Entdecken", "Insights", "Erkenntnisse"],
    },
    {
      title: "Saved",
      href: "/more?view=analytics#saved",
      keywords: ["Gespeichert"],
    },
  ],
};
