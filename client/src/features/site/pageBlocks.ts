export type PageType = "profile" | "project" | "article" | "blank";
export type PageWidth = "compact" | "standard" | "wide";
type Common = {
  id: string;
  title?: string;
  width?: "narrow" | "content" | "wide";
  alignment?: "left" | "center" | "right";
  spacing?: "compact" | "normal" | "spacious";
  hidden?: boolean;
};
export type PageImage = { assetId: string; alt: string; caption?: string };
type Section = { title: string; text: string };
export type PageBlock = Common &
  (
    | { kind: "text"; text: string }
    | ({ kind: "image" } & PageImage)
    | { kind: "gallery"; images: PageImage[] }
    | { kind: "features"; items: { title: string; description: string }[] }
    | {
        kind: "resources";
        items: { label: string; url: string; description?: string }[];
      }
    | { kind: "code"; language: string; code: string }
    | { kind: "accordion" | "tabs"; items: Section[] }
    | {
        kind: "statistics";
        items: { label: string; value: number; unit?: string }[];
        chart?: "values" | "bar";
        source?: string;
      }
    | { kind: "divider" }
  );
export const pageTypes = [
  {
    id: "profile",
    name: "Profile",
    description: "Personal identity, bio and links.",
  },
  {
    id: "project",
    name: "Project",
    description: "Product showcase, screenshots and resources.",
  },
  {
    id: "article",
    name: "Article",
    description: "Documentation and long-form reading.",
  },
  {
    id: "blank",
    name: "Blank",
    description: "A flexible canvas for your own blocks.",
  },
] as const;
export const blockTypes = [
  { id: "text", name: "Text" },
  { id: "image", name: "Image" },
  { id: "gallery", name: "Gallery" },
  { id: "features", name: "Feature grid" },
  { id: "resources", name: "Resources" },
  { id: "code", name: "Code" },
  { id: "accordion", name: "Accordion" },
  { id: "tabs", name: "Exclusive sections" },
  { id: "statistics", name: "Statistics" },
  { id: "divider", name: "Divider" },
] as const;
export function newBlock(kind: PageBlock["kind"]): PageBlock {
  const base = {
    id: crypto.randomUUID(),
    title: "",
    width: "content" as const,
    alignment: "left" as const,
    spacing: "normal" as const,
  };
  switch (kind) {
    case "text":
      return { ...base, kind, text: "" };
    case "image":
      return { ...base, kind, assetId: "", alt: "", caption: "" };
    case "gallery":
      return { ...base, kind, images: [{ assetId: "", alt: "", caption: "" }] };
    case "features":
      return { ...base, kind, items: [{ title: "", description: "" }] };
    case "resources":
      return {
        ...base,
        kind,
        items: [{ label: "", url: "", description: "" }],
      };
    case "code":
      return { ...base, kind, language: "json", code: "" };
    case "accordion":
    case "tabs":
      return { ...base, kind, items: [{ title: "", text: "" }] };
    case "statistics":
      return {
        ...base,
        kind,
        chart: "values",
        items: [{ label: "", value: 0, unit: "" }],
      };
    case "divider":
      return { ...base, kind };
  }
}
