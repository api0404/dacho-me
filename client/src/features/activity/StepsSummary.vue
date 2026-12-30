<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import WidgetMetric from "../home/WidgetMetric.vue";
import {
  extendedNumber,
  observedHours,
  recentStepAverage,
  type ActivityHistory,
} from "./model";
const history = ref<ActivityHistory>();
const today = computed(() =>
  history.value?.days.find(
    (day) => day.day === history.value?.to && observedHours(day) > 0,
  ),
);
const fmt = (n: number | null | undefined) =>
  n == null ? "—" : extendedNumber.format(n);
onMounted(async () => {
  try {
    history.value = await apiJson<ActivityHistory>("/activity/history?days=8");
  } catch {
    /* Optional context must not block session history. */
  }
});
</script>
<template>
  <a
    href="/training#movement"
    class="dashboard-panel dashboard-inset steps-summary-link"
  >
    <WidgetMetric label="Steps today" :value="fmt(today?.steps)" />
    <WidgetMetric
      secondary
      label="7-day average"
      :value="fmt(history && recentStepAverage(history))"
    />
    <AppIcon name="right" :size="18" />
  </a>
</template>
