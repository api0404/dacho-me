<script setup lang="ts">
import WidgetMetric from "../home/WidgetMetric.vue";
import type { weightSummary } from "./summary";

/** The leading numbers of the Weight card on Home and of the Weight page. */
defineProps<{
  summary: ReturnType<typeof weightSummary>;
  large?: boolean;
}>();
</script>
<template>
  <div class="weight-summary">
    <WidgetMetric
      :value="summary.value"
      unit="kg"
      :context="summary.context"
      :large="large"
    />
    <p v-if="summary.rate" class="widget-metric-label">
      <strong>{{ summary.rate }}</strong> per week
    </p>
    <slot />
  </div>
</template>
<style scoped>
.weight-summary {
  display: grid;
  align-content: start;
  gap: 2px;
}
</style>
