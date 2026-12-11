<script setup lang="ts">
defineProps<{ title?: string }>();
</script>
<template>
  <div class="page-toolbar">
    <div v-if="title || $slots.title" class="page-toolbar-title">
      <slot name="title"
        ><h2>{{ title }}</h2></slot
      >
    </div>
    <div class="page-toolbar-controls"><slot /></div>
  </div>
</template>
