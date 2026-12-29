import type { PaletteModule } from "../../shared/palette.ts";

export const digitalActivityPalette: PaletteModule = {
  title: "Digital Activity",
  href: "/more?view=digital-activity",
  icon: "digitalActivity",
  grants: ["digital_activity"],
  keywords: ["Bildschirmzeit", "Screen time", "Computer", "Apps", "Websites"],
  sections: [
    {
      title: "History",
      href: "/more?view=digital-activity#history",
      keywords: ["Verlauf"],
    },
  ],
};
