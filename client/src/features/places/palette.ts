import type { PaletteModule } from "../../shared/palette.ts";

export const placesPalette: PaletteModule = {
  title: "Places",
  href: "/places",
  icon: "places",
  keywords: ["Orte", "Standort", "Location", "Karte", "Map"],
  sections: [
    {
      title: "History",
      href: "/places#history",
      keywords: ["Verlauf", "Besuche", "Visits", "Wege", "Trips"],
    },
    {
      title: "Zones",
      href: "/places#zones",
      keywords: ["Zonen", "Adressen", "Addresses"],
    },
  ],
  dayHref: (day) => "/places?day=" + day + "#history",
};
