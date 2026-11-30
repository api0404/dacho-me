<script setup lang="ts">
defineProps<{ title: string; subtitle?: string }>();
</script>

<template>
  <div v-if="$slots.actions" class="page-heading">
    <h1 class="page-title">{{ title }}</h1>
    <div class="page-heading-actions"><slot name="actions" /></div>
  </div>
  <h1 v-else class="page-title">{{ title }}</h1>
  <p v-if="subtitle" class="page-subhead">{{ subtitle }}</p>
</template>
