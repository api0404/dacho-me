import { ref, watch } from "vue";
export type Appearance = "system" | "light" | "dark";
const storageKey = "dacho-theme";
const root = document.documentElement;
const system = window.matchMedia("(prefers-color-scheme: light)");
function preference(): Appearance {
  try {
    const value = localStorage.getItem(storageKey);
    return value === "light" || value === "system" ? value : "dark";
  } catch {
    return "dark";
  }
}
export const appearance = ref<Appearance>(preference());
export const lightMode = ref(root.dataset.theme === "light");
function apply() {
  lightMode.value =
    appearance.value === "light" ||
    (appearance.value === "system" && system.matches);
  root.dataset.theme = lightMode.value ? "light" : "dark";
  const color = getComputedStyle(root).getPropertyValue("--bg").trim();
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", color);
}
watch(appearance, apply, { immediate: true, flush: "sync" });
system.addEventListener("change", apply);
export function setAppearance(value: Appearance) {
  appearance.value = value;
  try {
    localStorage.setItem(storageKey, value);
  } catch {}
}
export function toggleLightMode() {
  setAppearance(lightMode.value ? "dark" : "light");
}
window.addEventListener("storage", (event) => {
  if (event.key === storageKey || event.key === null) {
    appearance.value = preference();
    apply();
  }
});
