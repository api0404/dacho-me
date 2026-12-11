import { ref, watch, type Ref } from "vue";

const mobileQuery = window.matchMedia(
  "(max-width: 739px), (max-width: 1100px) and (hover: none) and (pointer: coarse)",
);
const standaloneQuery = window.matchMedia("(display-mode: standalone)");
export const appReady = ref(false);
export const mobile = ref(mobileQuery.matches);
export const standalone = ref(
  standaloneQuery.matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true,
);
mobileQuery.addEventListener("change", (event) => {
  mobile.value = event.matches;
});
standaloneQuery.addEventListener("change", (event) => {
  standalone.value = event.matches;
});

// Only view preferences belong here, never credentials, personal records, or drafts.
export function useViewState<T extends string | number | boolean>(
  key: string,
  initial: T,
): Ref<T> {
  const route = new URL(location.href);
  const settingsPath = (
    {
      nutrition: "/nutrition",
      body: "/weight",
      activity: "/training",
    } as Record<string, string>
  )[route.searchParams.get("settings") || ""];
  const storageKey =
    "dacho-view:" + (settingsPath || location.pathname) + ":" + key;
  let value = initial;
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    );
    if (typeof saved === typeof initial) value = saved as T;
  } catch {
    /* Storage is optional. */
  }
  const state = ref(value) as Ref<T>;
  watch(state, (next) => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {}
  });
  return state;
}
