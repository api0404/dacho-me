<script setup lang="ts">
withDefaults(
  defineProps<{
    label: string;
    layout?: "list" | "cards" | "form" | "chart" | "profile";
    count?: number;
  }>(),
  { layout: "list", count: 3 },
);
</script>

<template>
  <div class="loading-skeleton" :data-layout="layout" role="status">
    <span class="skeleton-status">{{ label }}</span>
    <div class="skeleton-content" aria-hidden="true">
      <template v-if="layout === 'profile'">
        <div class="skeleton-profile-copy">
          <span class="skeleton-block skeleton-heading"></span>
          <span class="skeleton-block"></span>
          <span class="skeleton-block skeleton-line-short"></span>
        </div>
        <span class="skeleton-block skeleton-portrait"></span>
      </template>
      <template v-else-if="layout === 'chart'">
        <span class="skeleton-block skeleton-line-short"></span>
        <span class="skeleton-block skeleton-chart"></span>
        <span class="skeleton-block skeleton-line-short"></span>
      </template>
      <template v-else-if="layout === 'form'">
        <div v-for="field in count" :key="field" class="skeleton-field">
          <span class="skeleton-block skeleton-line-short"></span>
          <span class="skeleton-block skeleton-input"></span>
        </div>
      </template>
      <div
        v-for="item in layout === 'list' || layout === 'cards' ? count : 0"
        :key="item"
        class="skeleton-item"
      >
        <span class="skeleton-block skeleton-item-title"></span>
        <span class="skeleton-block skeleton-item-detail"></span>
      </div>
    </div>
  </div>
</template>
