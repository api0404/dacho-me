<script setup lang="ts">
defineProps<{ title?: string }>();
</script>
<template>
  <div class="page-toolbar date-toolbar">
    <div v-if="title || $slots.title" class="date-toolbar-title"><slot name="title"><h2>{{ title }}</h2></slot></div>
    <div class="date-toolbar-controls"><slot /></div>
  </div>
</template>
