<script setup lang="ts">
import { computed } from "vue";
import ChartInspection from "../../shared/ChartInspection.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { formatDayMonth } from "../../shared/format";
import { dayNumber, kgText, type Measurement } from "../weight/model";
import { weightSummary, type WeightGoalSettings } from "../weight/summary";
import WeightSummary from "../weight/WeightSummary.vue";
import { weightOverview } from "./model";
import WidgetCard from "./WidgetCard.vue";
import WidgetHeaderAction from "./WidgetHeaderAction.vue";
import WidgetState from "./WidgetState.vue";

const props = defineProps<{
  day: string;
  today: string;
  measurements?: Measurement[];
  settings?: WeightGoalSettings;
  loading?: boolean;
  error?: string;
}>();
defineEmits<{ retry: [] }>();

const weight = computed(() =>
  props.measurements
    ? weightOverview(props.measurements, props.day, props.settings?.target)
    : undefined,
);
const facts = computed(
  () =>
    weight.value &&
    weightSummary(weight.value, props.day, props.today, props.settings),
);
const chart = computed(() => {
  const series = weight.value?.series ?? [];
  if (series.length < 2) return undefined;
  const values = series.flatMap((point) => [point.kg, point.average]);
  const low = Math.min(...values),
    span = Math.max(Math.max(...values) - low, 0.2);
  const first = dayNumber(series[0].day),
    days = Math.max(1, dayNumber(props.day) - first);
  const y = (kg: number) => 0.94 - ((kg - low) / span) * 0.88;
  const points = series.map((point) => ({
    x: (dayNumber(point.day) - first) / days,
    y: y(point.average),
    dot: y(point.kg),
    label: formatDayMonth(point.day),
    values: [
      kgText(point.kg) + " kg",
      kgText(point.average) + " kg 7-day avg.",
    ],
  }));
  return {
    points,
    line: points
      .map((point, i) => `${i ? "L" : "M"} ${point.x * 200} ${point.y * 48}`)
      .join(" "),
    from: formatDayMonth(series[0].day),
    to: props.day === props.today ? "Today" : formatDayMonth(props.day),
  };
});
</script>
<template>
  <WidgetCard
    title="Weight"
    icon="weight"
    href="/weight"
    class="home-weight"
    :aria-busy="loading || undefined"
    :refresh-error="
      weight?.latest && error
        ? 'Could not refresh weight. Showing saved data.'
        : undefined
    "
    :refresh-busy="loading"
    @retry="$emit('retry')"
  >
    <template #controls>
      <WidgetHeaderAction
        href="/weight?action=log#weight"
        icon="add"
        label="Log weight"
      />
    </template>
    <LoadingSkeleton
      v-if="loading && !weight"
      :count="2"
      label="Loading weight…"
    />
    <div
      v-else-if="weight?.current != null"
      class="widget-body home-weight-details"
    >
      <WeightSummary v-if="facts" :summary="facts">
        <p v-if="facts.goal" class="widget-metric-label">{{ facts.goal }}</p>
      </WeightSummary>
      <div v-if="chart" class="home-weight-chart">
        <ChartInspection :points="chart.points" label="Weight, last five weeks">
          <svg
            viewBox="0 0 200 48"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              v-for="(point, index) in chart.points"
              :key="index"
              :d="`M ${point.x * 200} ${point.dot * 48} h 0`"
              class="home-weight-dot"
            />
            <path :d="chart.line" class="home-weight-line" />
          </svg>
        </ChartInspection>
        <div class="home-weight-dates" aria-hidden="true">
          <span>{{ chart.from }}</span><span>{{ chart.to }}</span>
        </div>
      </div>
    </div>
    <WidgetState
      v-else-if="error"
      title="Unable to refresh weight"
      :description="error"
      icon="warning"
      action="Retry"
      @action="$emit('retry')"
    />
    <p v-else class="home-note">No weight recorded yet.</p>
  </WidgetCard>
</template>
