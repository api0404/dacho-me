<script setup lang="ts">
import { computed } from "vue";
import ChartInspection from "../../shared/ChartInspection.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { formatNumber } from "../../shared/format";
import {
  dayNumber,
  kgText,
  weightTargetGap,
  weightGoalBoundary,
  type Measurement,
  type WeightGoalDirection,
} from "../weight/model";
import { weightOverview } from "./model";
import WidgetCard from "./WidgetCard.vue";
import WidgetHeaderAction from "./WidgetHeaderAction.vue";
import WidgetMetric from "./WidgetMetric.vue";
import WidgetState from "./WidgetState.vue";

const props = defineProps<{
  day: string;
  today: string;
  measurements?: Measurement[];
  settings?: {
    target?: number | null;
    direction?: WeightGoalDirection;
    activeGoal?: {
      targetMax?: number | null;
      direction?: WeightGoalDirection;
    } | null;
  };
  loading?: boolean;
  error?: string;
}>();
defineEmits<{ retry: [] }>();

const weight = computed(() =>
  props.measurements
    ? weightOverview(props.measurements, props.day, props.settings?.target)
    : undefined,
);
const kilos = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const signed = (value: number) =>
  (value > 0 ? "+" : value < 0 ? "−" : "±") + formatNumber(Math.abs(value), 2);
const context = computed(() => {
  const { average, latest } = weight.value ?? {};
  if (average != null) return "7-day average";
  return latest?.day === props.today
    ? "Today"
    : `On ${shortDate(latest?.day ?? props.day)}`;
});
const goal = computed(() => {
  const current = weight.value?.current,
    target = props.settings?.target,
    maximum = props.settings?.activeGoal?.targetMax;
  const gap = weightTargetGap(
    current,
    target,
    maximum,
    props.settings?.direction ?? props.settings?.activeGoal?.direction,
  );
  if (gap == null) return "";
  if (gap === 0) return "At target";
  return `${kilos.format(Math.abs(gap))} kg to ${formatNumber(weightGoalBoundary(current!, target!, maximum), 1)} kg`;
});
const shortDate = (value: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value + "T12:00:00Z"));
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
    label: shortDate(point.day),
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
    from: shortDate(series[0].day),
    to: props.day === props.today ? "Today" : shortDate(props.day),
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
      <div class="home-weight-summary">
        <WidgetMetric
          :value="kilos.format(weight.current)"
          unit="kg"
          :context="context"
        />
        <p v-if="weight.weeklyRate != null" class="widget-metric-label">
          <strong>{{ signed(weight.weeklyRate) }} kg</strong> per week
        </p>
        <p v-if="goal" class="widget-metric-label">{{ goal }}</p>
      </div>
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
