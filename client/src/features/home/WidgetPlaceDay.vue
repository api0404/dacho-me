<script setup lang="ts">
import type { DaySegment } from "./widgetModels";
defineProps<{ segments: DaySegment[] }>();
const hours = [0, 6, 12, 18, 24];
</script>
<template>
  <div class="widget-place-day">
    <div
      class="widget-place-track"
      role="img"
      :aria-label="'Today: ' + segments.map((item) => item.label).join(', ')"
    >
      <span
        v-for="(item, index) in segments"
        :key="index"
        :class="'widget-place-' + item.kind"
        :style="{ left: item.start + '%', width: item.width + '%' }"
        :title="item.label"
      />
    </div>
    <div class="widget-place-hours" aria-hidden="true">
      <span v-for="hour in hours" :key="hour">{{ hour }}</span>
    </div>
  </div>
</template>
