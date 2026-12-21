<script setup lang="ts">
import { computed, useId } from "vue";
import ChartInspection from "../../shared/ChartInspection.vue";
type Point = {
  x: number;
  y: number;
  label: string;
  values: string[];
  startsSegment?: boolean;
  selected?: boolean;
};
const props = defineProps<{
  points: Point[];
  label: string;
  selectedX?: number;
  compact?: boolean;
  sparkline?: boolean;
}>();
const path = computed(() =>
  props.points
    .map(
      (p, i) =>
        (i === 0 || p.startsSegment ? "M " : "L ") + p.x * 200 + " " + p.y * 48,
    )
    .join(" "),
);
const gradientId = useId();
const areas = computed(() => {
  const segments: Point[][] = [];
  for (const point of props.points) {
    if (!segments.length || point.startsSegment) segments.push([]);
    segments[segments.length - 1].push(point);
  }
  return segments
    .filter((segment) => segment.length > 1)
    .map((segment) => {
      const first = segment[0],
        last = segment[segment.length - 1];
      return (
        segment
          .map(
            (point, index) =>
              (index ? "L " : "M ") + point.x * 200 + " " + point.y * 48,
          )
          .join(" ") +
        " L " +
        last.x * 200 +
        " 48 L " +
        first.x * 200 +
        " 48 Z"
      );
    });
});
const markers = computed(() =>
  props.sparkline
    ? props.points.filter(
        (point) => point.selected || props.points.length === 1,
      )
    : props.points,
);
</script>
<template>
  <div class="widget-trend-chart" :class="{ 'widget-plot-compact': compact }">
    <ChartInspection :points="points" :label="label">
      <svg viewBox="0 0 200 48" preserveAspectRatio="none" aria-hidden="true">
        <line
          v-if="!sparkline"
          x1="0"
          x2="200"
          y1="47"
          y2="47"
          class="widget-chart-guide"
        />
        <line
          v-if="!sparkline"
          x1="0"
          x2="200"
          y1="24"
          y2="24"
          class="widget-chart-guide"
        />
        <line
          v-if="!sparkline && selectedX != null"
          :x1="selectedX * 200"
          :x2="selectedX * 200"
          y1="0"
          y2="48"
          class="widget-chart-selection"
        />
        <defs v-if="sparkline">
          <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="currentColor" stop-opacity=".14" />
            <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
          </linearGradient>
        </defs>
        <path
          v-for="(area, index) in sparkline ? areas : []"
          :key="'area-' + index"
          :d="area"
          :fill="'url(#' + gradientId + ')'"
        />
        <path
          v-if="path"
          :d="path"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          vector-effect="non-scaling-stroke"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle
          v-for="(point, index) in markers"
          :key="index"
          :cx="point.x * 200"
          :cy="point.y * 48"
          :r="point.selected || index === markers.length - 1 ? 2 : 1.2"
          fill="currentColor"
        />
      </svg>
    </ChartInspection>
  </div>
</template>
