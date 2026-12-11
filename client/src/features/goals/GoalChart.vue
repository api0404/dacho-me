<script setup lang="ts">
import ChartInspection from "../../shared/ChartInspection.vue";
import { computed, onMounted, onUnmounted, ref } from "vue";
import type { EvaluatedGoal } from "./model";
import { dateLabel, number } from "./model";
const props = defineProps<{ goal: EvaluatedGoal }>();
const container = ref<HTMLElement>(),
  width = ref(720);
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(() => {
    width.value = Math.max(280, container.value?.clientWidth ?? 720);
  });
  if (container.value) observer.observe(container.value);
});
onUnmounted(() => observer?.disconnect());
const points = computed(() => [
  ...props.goal.history,
  ...props.goal.requiredLine,
]);
const bounds = computed(() => {
  const xs = points.value.map((p) => Date.parse(p.day)),
    ys = points.value.map((p) => p.value);
  const lo = Math.min(...ys),
    hi = Math.max(...ys),
    padding = Math.max((hi - lo) * 0.15, 1);
  return {
    start: Math.min(...xs),
    end: Math.max(...xs),
    low: lo - padding,
    high: hi + padding,
  };
});
const x = (day: string) =>
  40 +
  ((Date.parse(day) - bounds.value.start) /
    Math.max(86400000, bounds.value.end - bounds.value.start)) *
    (width.value - 80);
const y = (value: number) =>
  190 -
  ((value - bounds.value.low) / (bounds.value.high - bounds.value.low)) * 160;
const line = (items: { day: string; value: number }[]) =>
  items.map((p) => `${x(p.day)},${y(p.value)}`).join(" ");
const inspection = computed(() =>
  [
    ...props.goal.history.map((point) => ({
      day: point.day,
      x: x(point.day) / width.value,
      y: y(point.value) / 225,
      label: dateLabel(point.day),
      values: [point.label, number(point.value) + " " + props.goal.unit],
    })),
    ...props.goal.requiredLine.map((point) => ({
      day: point.day,
      x: x(point.day) / width.value,
      y: y(point.value) / 225,
      label: dateLabel(point.day),
      values: [
        "Schedule reference · " + number(point.value) + " " + props.goal.unit,
      ],
    })),
  ].sort((a, b) => a.day.localeCompare(b.day)),
);
</script>
<template>
  <figure ref="container" class="goal-chart">
    <template v-if="points.length">
      <ChartInspection
        :points="inspection"
        :label="goal.name + ' history and required progression'"
      >
        <svg
          :viewBox="`0 0 ${width} 225`"
          role="img"
          :aria-label="goal.name + ' history and required progression'"
        >
          <line
            x1="40"
            :x2="width - 40"
            :y1="y(goal.targetValue)"
            :y2="y(goal.targetValue)"
            class="goal-chart-target"
          />
          <polyline
            v-if="goal.requiredLine.length"
            :points="line(goal.requiredLine)"
            class="goal-chart-required"
          />
          <polyline
            v-if="goal.history.length > 1"
            :points="line(goal.history)"
            class="goal-chart-recorded"
          />
          <circle
            v-for="(point, index) in goal.history"
            :key="point.id + index"
            :cx="x(point.day)"
            :cy="y(point.value)"
            r="3"
            class="goal-chart-dot"
          ></circle>
          <text x="40" y="218">
            {{ dateLabel(new Date(bounds.start).toISOString().slice(0, 10)) }}
          </text>
          <text :x="width - 40" y="218" text-anchor="end">
            {{ dateLabel(new Date(bounds.end).toISOString().slice(0, 10)) }}
          </text>
          <text x="40" y="17">{{ number(bounds.high) }} {{ goal.unit }}</text>
          <text
            :x="width - 40"
            :y="Math.max(30, y(goal.targetValue) - 7)"
            text-anchor="end"
          >
            Target {{ number(goal.targetValue) }}
          </text>
        </svg>
      </ChartInspection>
      <figcaption>
        <span
          >●
          {{
            goal.type === "weight_reps"
              ? "Estimated strength from recorded sets"
              : goal.type === "body_weight"
                ? "Recorded 7-day average"
                : "Recorded reps across required sets"
          }}</span
        ><span>┄ Schedule reference</span>
      </figcaption>
    </template>
    <p v-else class="muted">No compatible records yet.</p>
  </figure>
</template>
<style scoped>
.goal-chart {
  margin: 20px 0;
  min-width: 0;
}
svg {
  display: block;
  width: 100%;
  height: 225px;
  overflow: visible;
}
text {
  font: 12px system-ui;
  fill: var(--muted);
}
.goal-chart-target {
  stroke: var(--line);
  stroke-width: 1;
}
.goal-chart-required {
  stroke: var(--muted);
  stroke-width: 1.5;
  stroke-dasharray: 6 5;
  fill: none;
}
.goal-chart-recorded {
  stroke: var(--text);
  stroke-width: 2;
  fill: none;
}
.goal-chart-dot {
  fill: var(--text);
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  font-size: 0.75rem;
  color: var(--muted);
}
</style>
