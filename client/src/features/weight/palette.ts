import type { PaletteModule } from "../../shared/palette.ts";

export const weightPalette: PaletteModule = {
  title: "Body",
  href: "/weight",
  icon: "weight",
  keywords: ["Körper"],
  sections: [
    {
      title: "Weight",
      href: "/weight#weight",
      keywords: ["Gewicht", "Waage", "Scale", "Abnehmen", "Zunehmen"],
    },
    {
      title: "Measurements",
      href: "/weight#body",
      icon: "measurement",
      keywords: ["Maße", "Umfang", "Körperfett", "Body fat", "Taille", "Waist"],
    },
    {
      title: "Photos",
      href: "/weight#photos",
      keywords: ["Fotos", "Bilder", "Fortschritt", "Progress"],
    },
  ],
};
