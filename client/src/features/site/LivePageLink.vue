<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
defineProps<{ href: string }>();
</script>

<template>
  <a
    class="live-page-link"
    :href="href"
    target="_blank"
    rel="noopener noreferrer"
    aria-label="View live page"
    title="Open live page in a new tab"
  >
    <AppIcon name="external" :size="18" />
  </a>
</template>

<style scoped>
.live-page-link {
  display: inline-grid;
  place-items: center;
  width: var(--page-action-size, 40px);
  height: var(--page-action-size, 40px);
  box-sizing: border-box;
  border: 1px solid var(--control);
  border-radius: var(--dashboard-control-radius, 9px);
}
.live-page-link:hover {
  background: var(--panel-hover);
}
</style>
