export type LiveValue = { name: string; label: string; text: string };
export type GuidePart = {
  text: string;
  kind: "text" | "value" | "unknown";
};

/** Split a guide into plain text and live values, as an assistant would see it. */
export function guideParts(
  content: string,
  values: readonly LiveValue[],
): GuidePart[] {
  const known = new Map(values.map((value) => [value.name, value.text]));
  return content
    .split(/(\{\{[^{}]*\}\})/)
    .filter(Boolean)
    .map((text) => {
      const name = /^\{\{([^{}]*)\}\}$/.exec(text)?.[1].trim().toLowerCase();
      if (name === undefined) return { text, kind: "text" };
      const value = known.get(name);
      return value === undefined
        ? { text, kind: "unknown" }
        : { text: value, kind: "value" };
    });
}
