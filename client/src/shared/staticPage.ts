import { onBeforeUnmount, onMounted } from "vue";

const bodyPattern = /<body[^>]*>([\s\S]*?)<\/body>/i;
const stylePattern = /<style[^>]*>([\s\S]*?)<\/style>/gi;
const scriptPattern = /<script[^>]*>[\s\S]*?<\/script>/gi;

export const htmlBody = (documentSource: string) =>
  (documentSource.match(bodyPattern)?.[1] || documentSource).replace(
    scriptPattern,
    "",
  );
export const htmlStyles = (documentSource: string) =>
  [...documentSource.matchAll(stylePattern)]
    .map((match) => match[1])
    .join("\n");

export interface PageMetadata {
  title: string;
  description?: string;
  robots?: string;
  canonical?: string;
  bodyClass?: string;
}

export function useStaticPage(documentSource: string, metadata: PageMetadata) {
  const markup = htmlBody(documentSource);
  const css = htmlStyles(documentSource);
  let style: HTMLStyleElement | null = null;
  onMounted(() => {
    document.title = metadata.title;
    document.body.className = metadata.bodyClass || "";
    for (const [name, content] of [
      ["description", metadata.description],
      ["robots", metadata.robots],
    ] as const) {
      if (!content) continue;
      let element = document.head.querySelector<HTMLMetaElement>(
        `meta[name="${name}"]`,
      );
      if (!element) {
        element = document.createElement("meta");
        element.name = name;
        document.head.append(element);
      }
      element.content = content;
    }
    let canonical = document.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]',
    );
    if (metadata.canonical) {
      if (!canonical) {
        canonical = document.createElement("link");
        canonical.rel = "canonical";
        document.head.append(canonical);
      }
      canonical.href = metadata.canonical;
    } else canonical?.remove();
    style = document.createElement("style");
    style.dataset.vueSurface = metadata.title;
    style.textContent = css;
    document.head.append(style);
  });
  onBeforeUnmount(() => {
    style?.remove();
    document.body.className = "";
  });
  return markup;
}
