import { computed, ref } from "vue";
const key = "dacho-activity-shortcut";
let saved = "";
try {
  saved = localStorage.getItem(key) || "";
} catch {
  /* Optional device preference. */
}
export const activityShortcutName = ref(saved);
export const activityShortcutUrl = computed(() =>
  activityShortcutName.value
    ? "shortcuts://run-shortcut?name=" +
      encodeURIComponent(activityShortcutName.value)
    : "",
);
export function saveActivityShortcut(name: string) {
  const value = name.trim();
  if (value.length > 120)
    throw new Error("Use a shortcut name of up to 120 characters.");
  if (value) localStorage.setItem(key, value);
  else localStorage.removeItem(key);
  activityShortcutName.value = value;
}
