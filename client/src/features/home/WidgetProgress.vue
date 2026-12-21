<script setup lang="ts">
import { computed } from "vue";
const props = defineProps<{ value: number; label: string; accent?: string }>();
const fraction = computed(() =>
  Number.isFinite(props.value) ? Math.max(0, Math.min(1, props.value)) : 0,
);
</script>
<template>
  <progress
    class="widget-progress"
    :value="fraction"
    max="1"
    :aria-label="label"
    :style="accent ? { '--widget-progress-ink': accent } : undefined"
  />
</template>
