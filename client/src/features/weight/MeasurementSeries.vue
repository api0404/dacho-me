<script setup lang="ts">
import { computed } from "vue";
const props = defineProps<{
  series: { label: string; points: { date: string; value: number }[] }[];
  unit: string;
}>();
const width = 640,
  height = 220,
  left = 46,
  right = 624,
  top = 14,
  bottom = 185;
const data = computed(() => props.series.flatMap((s) => s.points));
const bounds = computed(() => {
  const values = data.value.map((p) => p.value);
  const dates = data.value.map((p) => Date.parse(p.date));
  const low = Math.max(0, Math.floor((Math.min(...values) - 5) / 10) * 10);
  const high = Math.max(
    low + 20,
    Math.ceil((Math.max(...values) + 5) / 10) * 10,
  );
  return { low, high, first: Math.min(...dates), last: Math.max(...dates) };
});
const x = (date: string) =>
  bounds.value.first === bounds.value.last
    ? (left + right) / 2
    : left +
      ((Date.parse(date) - bounds.value.first) /
        (bounds.value.last - bounds.value.first)) *
        (right - left);
const y = (value: number) =>
  bottom -
  ((value - bounds.value.low) / (bounds.value.high - bounds.value.low)) *
    (bottom - top);
const ticks = computed(() =>
  Array.from(
    { length: 5 },
    (_, i) =>
      bounds.value.low + (i * (bounds.value.high - bounds.value.low)) / 4,
  ),
);
const dateLabel = (date: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "Europe/Vienna",
  }).format(new Date(date));
const endpoints = computed(() => {
  if (!data.value.length) return [];
  const sorted = [...data.value].sort(
    (a, b) => Date.parse(a.date) - Date.parse(b.date),
  );
  return bounds.value.first === bounds.value.last
    ? [sorted[0]]
    : [sorted[0], sorted[sorted.length - 1]];
});
</script>
<template>
  <figure v-if="data.length" class="measurement-series">
    <svg
      :viewBox="`0 0 ${width} ${height}`"
      role="img"
      :aria-label="
        series.map((s) => s.label).join(' and ') + ' over time, ' + unit
      "
    >
      <g v-for="tick in ticks" :key="tick">
        <line
          :x1="left"
          :x2="right"
          :y1="y(tick)"
          :y2="y(tick)"
          class="grid-line"
        />
        <text :x="left - 7" :y="y(tick) + 4" text-anchor="end">
          {{ Math.round(tick) }}
        </text>
      </g>
      <g
        v-for="(item, index) in series"
        :key="item.label"
        :class="'series-' + (index % 2)"
      >
        <polyline
          :points="
            item.points.map((p) => x(p.date) + ',' + y(p.value)).join(' ')
          "
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        />
        <circle
          v-for="(point, i) in item.points"
          :key="i"
          :cx="x(point.date)"
          :cy="y(point.value)"
          r="4"
          fill="currentColor"
        >
          <title>
            {{ dateLabel(point.date) }} · {{ item.label }}: {{ point.value }}
            {{ unit }}
          </title>
        </circle>
      </g>
      <text
        v-for="(point, i) in endpoints"
        :key="i"
        :x="x(point.date)"
        y="205"
        :text-anchor="
          endpoints.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'
        "
      >
        {{ dateLabel(point.date) }}
      </text>
    </svg>
    <figcaption>
      <span
        v-for="(item, index) in series"
        :key="item.label"
        :class="'series-' + (index % 2)"
        >● {{ item.label }} ({{ unit }})</span
      >
    </figcaption>
  </figure>
</template>
<style scoped>
.measurement-series {
  margin: 0;
  min-width: 0;
}
.measurement-series svg {
  width: 100%;
  display: block;
}
.grid-line {
  stroke: var(--line);
}
text {
  font: 12px system-ui;
  fill: var(--muted);
}
.series-0 {
  color: var(--accent);
}
.series-1 {
  color: var(--accent-secondary);
}
.series-1 polyline {
  stroke-dasharray: 6 4;
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  justify-content: center;
  font-size: 0.85rem;
}
</style>
