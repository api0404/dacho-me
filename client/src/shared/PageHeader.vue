<script setup lang="ts">
defineProps<{ title: string; subtitle?: string }>();
</script>

<template>
  <h1 class="page-title">{{ title }}</h1>
  <p v-if="subtitle" class="page-subhead">{{ subtitle }}</p>
</template>
