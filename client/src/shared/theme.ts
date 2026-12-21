import { ref, watch } from "vue";
import {
  defaultPreferences,
  normalizeAppearance,
  normalizePreferences,
  parsePreferences,
  resolveTheme,
} from "./appearance-model";
import type { Appearance, AppearancePreferences } from "./appearance-model";
export type { Appearance } from "./appearance-model";

const storageKey = "dacho-theme";
const preferencesKey = "dacho-appearance";
const root = document.documentElement;
const system = window.matchMedia("(prefers-color-scheme: light)");
function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
export const appearance = ref<Appearance>(
  normalizeAppearance(stored(storageKey)),
);
export const appearancePreferences = ref<AppearancePreferences>(
  parsePreferences(stored(preferencesKey)),
);
export const lightMode = ref(root.dataset.theme === "light");
export const appearanceRevision = ref(0);
function apply() {
  const theme = resolveTheme(appearance.value, system.matches);
  const preferences = appearancePreferences.value;
  root.dataset.theme = theme;
  root.dataset.accent = preferences.accent;
  root.dataset.density = preferences.density;
  root.dataset.surface = preferences.surface;
  lightMode.value = theme === "light";
  const color = getComputedStyle(root).getPropertyValue("--bg").trim();
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", color);
  appearanceRevision.value++;
}
watch([appearance, appearancePreferences], apply, {
  immediate: true,
  flush: "sync",
});
system.addEventListener("change", apply);
export function setAppearance(value: Appearance) {
  appearance.value = normalizeAppearance(value);
  persist(storageKey, appearance.value);
}
export function setAppearancePreferences(
  value: Partial<AppearancePreferences>,
) {
  appearancePreferences.value = normalizePreferences({
    ...appearancePreferences.value,
    ...value,
  });
  persist(preferencesKey, JSON.stringify(appearancePreferences.value));
}
export function resetAppearance() {
  setAppearance("dark");
  setAppearancePreferences(defaultPreferences);
}
export function toggleLightMode() {
  setAppearance(lightMode.value ? "dark" : "light");
}
window.addEventListener("storage", (event) => {
  if (event.key === storageKey || event.key === null)
    appearance.value = normalizeAppearance(stored(storageKey));
  if (event.key === preferencesKey || event.key === null)
    appearancePreferences.value = parsePreferences(stored(preferencesKey));
});
