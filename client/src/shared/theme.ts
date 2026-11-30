import { ref, watch } from "vue";

const storageKey = "dacho-theme";
const root = document.documentElement;
export const lightMode = ref(root.dataset.theme === "light");

watch(lightMode, enabled => {
  root.dataset.theme = enabled ? "light" : "dark";
  const color = getComputedStyle(root).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
}, { immediate: true, flush: "sync" });

export function toggleLightMode() {
  lightMode.value = !lightMode.value;
  try {
    localStorage.setItem(storageKey, lightMode.value ? "light" : "dark");
  } catch {
    // The current page can still switch themes without storage.
  }
}

window.addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) lightMode.value = event.newValue === "light";
});
