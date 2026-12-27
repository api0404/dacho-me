<script setup lang="ts">
import { compactDuration, displayDay, percent } from "./report-format";
import { uniqueTime, type Basis } from "./activity-model";
import type { Day } from "./types";

defineProps<{ days: Day[]; basis: Basis }>();
</script>

<template>
  <div class="tracker-period-chart">
    <div v-for="d in days" :key="d.day" class="tracker-period-chart-row">
      <small>{{
        displayDay(d.day, {
          weekday: "short",
          day: "numeric",
          month: "short",
        })
      }}</small>
      <div class="tracker-distribution-track">
        <span
          class="digital-confirmed-fill"
          :style="{
            width: percent(d.unique, d.calendarEnd - d.start) + '%',
          }"
        />
        <span
          v-if="basis === 'estimated'"
          class="digital-inferred-fill"
          :style="{
            width:
              percent(
                Math.max(0, uniqueTime(d, basis) - d.unique),
                d.calendarEnd - d.start,
              ) + '%',
          }"
        />
      </div>
      <strong>{{
        d.deviceTime || d.afk || d.unknown
          ? compactDuration(uniqueTime(d, basis))
          : "—"
      }}</strong>
    </div>
  </div>
</template>

<style scoped src="./digital-page.css"></style>
