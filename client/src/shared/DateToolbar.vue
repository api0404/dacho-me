<script setup lang="ts">
defineProps<{ title?: string }>();
</script>
<template>
  <div class="date-toolbar">
    <div v-if="title || $slots.title" class="date-toolbar-title"><slot name="title"><h2>{{ title }}</h2></slot></div>
    <div class="date-toolbar-controls"><slot /></div>
  </div>
</template>
<style>
.date-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; min-width: 0; margin-bottom: 12px; padding-block: 8px; background: var(--bg); }
.date-toolbar-title { min-width: 0; }
.dashboard-page .date-toolbar-title :is(h2, p) { margin: 0; }
.date-toolbar-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; max-width: 100%; }
.dashboard-stack > .date-toolbar { margin-bottom: 0; }
@media (max-width:739px), (max-width:1100px) and (hover:none) and (pointer:coarse) {
  .has-mobile-shell .date-toolbar { position: sticky; top: calc(var(--app-bar-height) + var(--app-safe-top) + 51px); z-index: 19; align-self: start; border-bottom: 1px solid var(--line); }
  .has-mobile-shell .home-page .date-toolbar { top: calc(var(--app-bar-height) + var(--app-safe-top)); }
}
</style>
