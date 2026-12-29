import type { PaletteModule } from "../../shared/palette.ts";

export const libraryPalette: PaletteModule = {
  title: "Files",
  href: "/files",
  icon: "files",
  keywords: ["Dateien", "Bibliothek", "Library", "Dokumente", "Documents"],
  sections: [
    {
      title: "Collections",
      href: "/files#collections",
      icon: "folder",
      keywords: ["Sammlungen", "Ordner", "Folders"],
    },
    {
      title: "Short links",
      href: "/files#links",
      icon: "link",
      keywords: ["Kurzlinks"],
    },
    {
      title: "Upload",
      href: "/files#upload",
      icon: "add",
      keywords: ["Hochladen"],
    },
  ],
};
