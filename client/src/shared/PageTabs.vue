<script setup lang="ts">
defineProps<{ label: string }>();
</script>

<template>
  <nav class="page-subhead page-tabs" :aria-label="label"><slot /></nav>
</template>
