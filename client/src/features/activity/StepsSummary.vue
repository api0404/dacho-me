<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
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
  <a href="/training#movement" class="activity-session-link steps-summary-link">
    <div>
      <small>Steps today</small><strong>{{ fmt(today?.steps) }}</strong>
    </div>
    <div>
      <small>7-day average</small
      ><strong>{{ fmt(history && recentStepAverage(history)) }}</strong>
    </div>
    <small>Steps ›</small>
  </a>
</template>
