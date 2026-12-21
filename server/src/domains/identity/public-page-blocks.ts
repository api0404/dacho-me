import { z } from "zod";
import { escapeHtml as e } from "../../shared/html.js";
import { HttpError } from "../../shared/errors.js";

export const pageTypes = ["profile", "project", "article", "blank"] as const;
export const pageWidths = ["compact", "standard", "wide"] as const;
export const pageTypeSchema = z.enum(pageTypes);
export const pageWidthSchema = z.enum(pageWidths);
export type PageType = z.infer<typeof pageTypeSchema>;
export type PageWidth = z.infer<typeof pageWidthSchema>;
const title = z.string().max(120);
const common = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  title: title.optional(),
  width: z.enum(["narrow", "content", "wide"]).optional(),
  alignment: z.enum(["left", "center", "right"]).optional(),
  spacing: z.enum(["compact", "normal", "spacious"]).optional(),
  hidden: z.boolean().optional(),
};
const text = z.string().max(6000);
const url = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const u = new URL(value);
      return u.protocol === "https:" && !u.username && !u.password;
    } catch {
      return false;
    }
  }, "Use a valid HTTPS URL.");
const image = z.strictObject({
  assetId: z.uuid(),
  alt: z.string().max(300),
  caption: z.string().max(300).optional(),
});
const resource = z.strictObject({
  label: z.string().min(1).max(100),
  url,
  description: z.string().max(300).optional(),
});
const feature = z.strictObject({ title, description: z.string().max(600) });
const section = z.strictObject({ title, text: z.string().max(3000) });
const statistic = z.strictObject({
  label: z.string().max(100),
  value: z.number().finite(),
  unit: z.string().max(30).optional(),
});
export const pageBlockSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("text"), text }),
  z.strictObject({ ...common, kind: z.literal("image"), ...image.shape }),
  z.strictObject({
    ...common,
    kind: z.literal("gallery"),
    images: z.array(image).min(1).max(8),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("features"),
    items: z.array(feature).min(1).max(8),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("resources"),
    items: z.array(resource).min(1).max(12),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("code"),
    language: z.string().max(30),
    code: text,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("accordion"),
    items: z.array(section).min(1).max(8),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("tabs"),
    items: z.array(section).min(1).max(8),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("statistics"),
    items: z.array(statistic).min(1).max(12),
    chart: z.enum(["values", "bar"]).optional(),
    source: z.string().max(300).optional(),
  }),
  z.strictObject({ ...common, kind: z.literal("divider") }),
]);
export type PageBlock = z.infer<typeof pageBlockSchema>;
export const pageBlocksSchema = z.array(pageBlockSchema).max(40);
export function parsePageBlocks(value: unknown): PageBlock[] {
  const result = pageBlocksSchema.safeParse(value);
  if (!result.success)
    throw new HttpError(
      400,
      "Invalid page blocks: " + result.error.issues[0]?.message,
    );
  const blocks = result.data;
  if (new Set(blocks.map((b) => b.id)).size !== blocks.length)
    throw new HttpError(400, "Block IDs must be unique.");
  if (JSON.stringify(blocks).length > 40000)
    throw new HttpError(413, "Page blocks must be at most 40,000 characters.");
  return blocks;
}

export function blockAssetIds(blocks: PageBlock[], visibleOnly = false) {
  return [
    ...new Set(
      blocks
        .filter((b) => !visibleOnly || !b.hidden)
        .flatMap((b) =>
          b.kind === "image"
            ? [b.assetId]
            : b.kind === "gallery"
              ? b.images.map((i) => i.assetId)
              : [],
        ),
    ),
  ];
}

// Deliberately limited Markdown subset. Every token is escaped before it is
// placed in HTML; raw HTML, embedded scripts and arbitrary embeds are not supported.
function inline(value: string) {
  return value
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)
    .map((token) =>
      token.startsWith("**") && token.endsWith("**") && token.length > 4
        ? "<strong>" + e(token.slice(2, -2)) + "</strong>"
        : token.startsWith("`") && token.endsWith("`") && token.length > 2
          ? "<code>" + e(token.slice(1, -1)) + "</code>"
          : e(token),
    )
    .join("");
}
export function renderPageText(value: string) {
  const out: string[] = [];
  let list = false;
  const close = () => {
    if (list) {
      out.push("</ul>");
      list = false;
    }
  };
  for (const raw of value.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const heading = /^(#{2,4})\s+(.+)$/.exec(line);
    if (/^[-*]\s+/.test(line)) {
      if (!list) {
        out.push("<ul>");
        list = true;
      }
      out.push("<li>" + inline(line.slice(2)) + "</li>");
    } else {
      close();
      if (heading)
        out.push(
          "<h" +
            heading[1].length +
            ">" +
            inline(heading[2]) +
            "</h" +
            heading[1].length +
            ">",
        );
      else if (line) out.push("<p>" + inline(line) + "</p>");
    }
  }
  close();
  return out.join("");
}
type ResolvedLink = {
  label: string;
  url: string;
  pinned?: boolean;
  description?: string;
};
export type TypedPage = {
  name: string;
  bio: string;
  introduction?: string;
  featuredTitle?: string;
  links: ResolvedLink[];
  featured: ResolvedLink[];
  image: string | null;
  pageType: PageType;
  layoutWidth: PageWidth;
  blocks: PageBlock[];
};
function safeLink(value: string) {
  return url.safeParse(value).success ? value : null;
}
const linkHtml = (item: ResolvedLink) => {
  const href = safeLink(item.url);
  return href
    ? '<a href="' +
        e(href) +
        '" rel="noopener noreferrer"' +
        (item.pinned ? ' class="typed-primary-link"' : "") +
        ">" +
        e(item.label) +
        "</a>"
    : "";
};
function imageHtml(
  item: z.infer<typeof image>,
  assetUrl: (id: string) => string,
) {
  const src = e(assetUrl(item.assetId));
  return (
    '<figure class="typed-image"><a href="' +
    src +
    '" target="_blank" rel="noopener noreferrer" aria-label="Open full image: ' +
    e(item.alt || "Screenshot") +
    '"><img src="' +
    src +
    '" alt="' +
    e(item.alt) +
    '" loading="lazy" decoding="async"></a>' +
    (item.caption ? "<figcaption>" + e(item.caption) + "</figcaption>" : "") +
    "</figure>"
  );
}
function renderBlock(block: PageBlock, assetUrl: (id: string) => string) {
  if (block.hidden) return "";
  const heading = block.title ? "<h2>" + e(block.title) + "</h2>" : "";
  let content = "";
  switch (block.kind) {
    case "text":
      content = renderPageText(block.text);
      break;
    case "image":
      content = imageHtml(block, assetUrl);
      break;
    case "gallery":
      content =
        '<div class="typed-gallery">' +
        block.images.map((i) => imageHtml(i, assetUrl)).join("") +
        "</div>";
      break;
    case "features":
      content =
        '<div class="typed-feature-grid">' +
        block.items
          .map(
            (i) =>
              "<article><h3>" +
              e(i.title) +
              "</h3><p>" +
              e(i.description) +
              "</p></article>",
          )
          .join("") +
        "</div>";
      break;
    case "resources":
      content =
        '<div class="typed-resources">' +
        block.items
          .map(
            (i) =>
              "<article>" +
              linkHtml(i) +
              (i.description ? "<p>" + e(i.description) + "</p>" : "") +
              "</article>",
          )
          .join("") +
        "</div>";
      break;
    case "code":
      content =
        '<div class="typed-code"><div class="typed-code-header"><span>' +
        e(block.language || "Text") +
        '</span><button type="button" data-page-copy>Copy</button></div><pre><code>' +
        e(block.code) +
        "</code></pre></div>";
      break;
    case "accordion":
      content = block.items
        .map(
          (i) =>
            "<details><summary>" +
            e(i.title) +
            "</summary>" +
            renderPageText(i.text) +
            "</details>",
        )
        .join("");
      break;
    case "tabs":
      content =
        '<div class="typed-tabs">' +
        block.items
          .map(
            (i, n) =>
              '<details name="page-tabs-' +
              e(block.id) +
              '"' +
              (n === 0 ? " open" : "") +
              "><summary>" +
              e(i.title) +
              "</summary>" +
              renderPageText(i.text) +
              "</details>",
          )
          .join("") +
        "</div>";
      break;
    case "statistics": {
      const max = Math.max(1, ...block.items.map((i) => Math.abs(i.value)));
      content =
        '<div class="typed-statistics">' +
        block.items
          .map(
            (i) =>
              "<div><span>" +
              e(i.label) +
              "</span><strong>" +
              e(i.value) +
              (i.unit ? " " + e(i.unit) : "") +
              "</strong>" +
              (block.chart === "bar"
                ? '<meter min="0" max="' +
                  max +
                  '" value="' +
                  Math.abs(i.value) +
                  '" aria-label="' +
                  e(i.label) +
                  ' magnitude"></meter>'
                : "") +
              "</div>",
          )
          .join("") +
        "</div>" +
        (block.source
          ? '<p class="typed-caption">' + e(block.source) + "</p>"
          : "");
      break;
    }
    case "divider":
      content = "<hr>";
      break;
  }
  return (
    '<section id="block-' +
    e(block.id) +
    '" class="typed-block typed-width-' +
    (block.width || "content") +
    " typed-align-" +
    (block.alignment || "left") +
    " typed-spacing-" +
    (block.spacing || "normal") +
    '">' +
    heading +
    content +
    "</section>"
  );
}
export function renderTypedPage(
  page: TypedPage,
  assetUrl: (id: string) => string,
) {
  const items = page.blocks.filter((b) => !b.hidden);
  const nav = items.filter((b) => b.title && b.kind !== "divider");
  return (
    '<main class="typed-public-page typed-page-' +
    page.pageType +
    " typed-layout-" +
    page.layoutWidth +
    '">' +
    '<header class="typed-hero"><h1>' +
    e(page.name) +
    "</h1>" +
    (page.bio ? '<p class="typed-tagline">' + e(page.bio) + "</p>" : "") +
    (page.links.length
      ? '<nav class="typed-links" aria-label="Page links">' +
        page.links.map(linkHtml).join("") +
        "</nav>"
      : "") +
    "</header>" +
    (page.image
      ? '<figure class="typed-hero-image"><a href="' +
        e(page.image) +
        '" target="_blank" rel="noopener noreferrer"><img src="' +
        e(page.image) +
        '" alt="' +
        e(page.name) +
        ' preview"></a></figure>'
      : "") +
    (nav.length > 1
      ? '<nav class="typed-contents" aria-label="Page sections">' +
        nav
          .map((b) => '<a href="#block-' + e(b.id) + '">' + e(b.title) + "</a>")
          .join("") +
        "</nav>"
      : "") +
    (page.introduction
      ? '<section class="typed-introduction">' +
        renderPageText(page.introduction) +
        "</section>"
      : "") +
    items.map((b) => renderBlock(b, assetUrl)).join("") +
    (page.featured.length
      ? '<section class="typed-block typed-resources"><h2>' +
        e(page.featuredTitle || "Resources") +
        "</h2>" +
        page.featured
          .map(
            (i) =>
              "<article>" +
              linkHtml(i) +
              (i.description ? "<p>" + e(i.description) + "</p>" : "") +
              "</article>",
          )
          .join("") +
        "</section>"
      : "") +
    "</main>"
  );
}
