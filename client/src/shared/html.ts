/** Markup that is safe to insert. Only html`…` and icon() create it. */
export class SafeHtml {
  readonly #markup: string;
  constructor(markup: string) {
    this.#markup = markup;
  }
  toString() {
    return this.#markup;
  }
}
type HtmlValue =
  SafeHtml | string | number | null | undefined | false | readonly HtmlValue[];

export const escapeHtml = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );

function insert(value: HtmlValue): string {
  if (value === null || value === undefined || value === false) return "";
  if (value instanceof SafeHtml) return value.toString();
  if (typeof value === "object") return value.map(insert).join("");
  return escapeHtml(value);
}

/** Escapes every value. Quote attributes that contain one. */
export const html = (parts: TemplateStringsArray, ...values: HtmlValue[]) =>
  new SafeHtml(
    parts.reduce(
      (markup, part, index) => markup + insert(values[index - 1]) + part,
    ),
  );

/** The only place that may assign innerHTML; ESLint rejects other uses. */
export function renderHtml(
  element: Element,
  markup: SafeHtml | readonly SafeHtml[],
) {
  // eslint-disable-next-line no-restricted-syntax
  element.innerHTML = insert(markup);
}
