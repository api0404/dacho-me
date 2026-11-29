<script setup lang="ts">
defineProps<{ title: string; headingId?: string }>();
</script>

<template>
  <div class="dashboard-heading">
    <h2 :id="headingId">{{ title }}</h2>
    <slot />
  </div>
</template>
