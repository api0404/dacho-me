<script setup lang="ts">
defineProps<{ name: string }>();
const paths: Record<string, string> = {
  home: "M3 10 12 3l9 7v11h-6v-7H9v7H3z",
  nutrition: "M5 3v6m3-6v6M3 3v5a3 3 0 0 0 6 0V3M6 11v10M16 3c-3 3-3 9 0 9h3M19 3v18",
  weight: "M12 3v18M4 7h16M5 7l-3 7h6L5 7M19 7l-3 7h6l-3-7M2 14a3 3 0 0 0 6 0m8 0a3 3 0 0 0 6 0M7 21h10",
  activity: "M8 3c-2.5 0-4 4-3 7l1 3h4l1-5C11 6 10 3 8 3M7 16v4a2 2 0 0 0 4 0v-4M18 4c-2.5 0-4 4-3 7l1 3h4l1-5c0-2-1-5-3-5M17 17v3a2 2 0 0 0 4 0v-3",
  training: "M3 8v8m3-10v12m0-6h12m0-6v12m3-10v8",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  calendar: "M5 5h14v16H5zM8 3v4m8-4v4M5 10h14m-10 4h.01M13 14h.01M9 17h.01M13 17h.01",
};
</script>
<template><svg class="app-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name] || paths.more" /></svg></template>
