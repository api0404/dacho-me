<script setup lang="ts">
import type { WidgetView } from "./widgetModels";
const props = defineProps<{
  rows: NonNullable<WidgetView["coverage"]>;
  dates?: string[];
  single?: boolean;
  future?: boolean[];
  presentLabel?: string;
  missingLabel?: string;
}>();
function label(day: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
}
</script>
<template>
  <div class="widget-coverage" :class="{ 'widget-coverage-single': single }">
    <div class="widget-coverage-header">
      <span v-if="!single"></span>
      <div class="widget-coverage-days">
        <small v-for="(date, i) in dates ?? []" :key="i" :title="date">{{
          label(date).slice(0, 2)
        }}</small>
      </div>
    </div>
    <div v-for="row in rows" :key="row.label" class="widget-coverage-row">
      <span v-if="!single">{{ row.label }}</span>
      <div
        class="widget-coverage-days"
        :aria-label="
          row.label + ' · ' + row.days.filter(Boolean).length + ' of 7 days'
        "
      >
        <span
          v-for="(recorded, index) in row.days"
          :key="index"
          :class="{ recorded, future: future?.[index] }"
          :title="
            (dates?.[index] ?? '') +
            ' · ' +
            (future?.[index]
              ? 'Future day'
              : recorded
                ? presentLabel || 'Record present'
                : missingLabel || 'No qualifying record')
          "
        ></span>
      </div>
    </div>
  </div>
</template>
