<script setup lang="ts">
defineProps<{ href: string }>();
</script>

<template>
  <a class="live-page-link" :href="href" target="_blank" rel="noopener noreferrer"
    aria-label="View live page" title="Open live page in a new tab">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7M15 4h5v5M10 14 20 4" />
    </svg>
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
.live-page-link:hover { background: var(--panel-hover); }
</style>
