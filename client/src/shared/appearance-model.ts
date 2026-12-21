export const appearances = ["system", "light", "dark"] as const;
export const accents = [
  "default",
  "blue",
  "red",
  "green",
  "amber",
  "mono",
] as const;
export const densities = ["compact", "comfortable", "spacious"] as const;
export const surfaces = ["default", "contrast"] as const;

export type Appearance = (typeof appearances)[number];
export type Accent = (typeof accents)[number];
export type Density = (typeof densities)[number];
export type Surface = (typeof surfaces)[number];
export type AppearancePreferences = {
  accent: Accent;
  density: Density;
  surface: Surface;
};
export const defaultPreferences: Readonly<AppearancePreferences> = {
  accent: "default",
  density: "comfortable",
  surface: "default",
};
function choice<T extends string>(
  options: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return typeof value === "string" && options.includes(value as T)
    ? (value as T)
    : fallback;
}
export function normalizeAppearance(value: unknown): Appearance {
  return choice(appearances, value, "dark");
}
export function normalizePreferences(value: unknown): AppearancePreferences {
  const input =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  return {
    accent: choice(accents, input.accent, defaultPreferences.accent),
    density: choice(densities, input.density, defaultPreferences.density),
    surface: choice(surfaces, input.surface, defaultPreferences.surface),
  };
}
export function parsePreferences(value: string | null): AppearancePreferences {
  try {
    return normalizePreferences(JSON.parse(value ?? "null"));
  } catch {
    return normalizePreferences(null);
  }
}
export function resolveTheme(
  appearance: Appearance,
  systemLight: boolean,
): "light" | "dark" {
  return appearance === "light" || (appearance === "system" && systemLight)
    ? "light"
    : "dark";
}
