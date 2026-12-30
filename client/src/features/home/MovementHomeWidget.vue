<script setup lang="ts">
import { computed } from "vue";
import ChartInspection from "../../shared/ChartInspection.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { previousStepWindow, type ActivityDay } from "../activity/model";
import { activityShortcutUrl } from "../activity/shortcut";
import { formatDay } from "../nutrition/types";
import { movementForDay } from "./model";
import WidgetCard from "./WidgetCard.vue";
import WidgetHeaderAction from "./WidgetHeaderAction.vue";
import WidgetMetric from "./WidgetMetric.vue";
import WidgetState from "./WidgetState.vue";

const props = defineProps<{
  day: string;
  days?: ActivityDay[];
  loading?: boolean;
  error?: string;
}>();
defineEmits<{ retry: []; sync: [] }>();

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const letter = new Intl.DateTimeFormat(undefined, {
  weekday: "narrow",
  timeZone: "UTC",
});
const movement = computed(() => movementForDay(props.days ?? [], props.day));
const before = computed(() => previousStepWindow(props.days ?? [], props.day));
const average = computed(() =>
  before.value.average == null
    ? ""
    : `Average ${number.format(before.value.average)}` +
      (before.value.count < 7 ? ` · ${before.value.count} of 7 days` : ""),
);
/* The seven days before the selected one, and that day itself so far. */
const chart = computed(() => {
  const steps = movement.value.historical
    ? null
    : (movement.value.day?.steps ?? null);
  const values = [...before.value.values, steps];
  const top = Math.max(1, ...values.map((value) => value ?? 0));
  const bars = [...before.value.dates, props.day].map((date, index) => ({
    date,
    steps: values[index],
    height: ((values[index] ?? 0) / top) * 100,
    letter: letter.format(new Date(date + "T12:00:00Z")),
  }));
  return {
    bars,
    average:
      before.value.average == null ? null : (before.value.average / top) * 100,
    points: bars.map((bar, index) => ({
      x: (index + 0.5) / bars.length,
      y: bar.steps == null ? undefined : 1 - bar.height / 100,
      label: formatDay(bar.date),
      values: [
        bar.steps == null
          ? "No complete data"
          : number.format(bar.steps) + " steps",
      ],
    })),
  };
});
</script>
<template>
  <WidgetCard
    title="Movement"
    icon="activity"
    href="/training#movement"
    class="home-activity"
    :aria-busy="loading || undefined"
    :refresh-error="days && error ? error + ' Showing loaded data.' : undefined"
    :refresh-busy="loading"
    @retry="$emit('retry')"
  >
    <template #controls>
      <WidgetHeaderAction
        v-if="activityShortcutUrl"
        :href="activityShortcutUrl"
        icon="sync"
        label="Sync activity"
        rel="external"
        @click="$emit('sync')"
      />
      <WidgetHeaderAction
        v-else
        href="/training#activity-settings"
        icon="sync"
        label="Set up shortcut"
      />
    </template>
    <LoadingSkeleton
      v-if="loading && !days"
      :count="2"
      label="Loading activity…"
    />
    <div v-else-if="days" class="widget-body home-movement">
      <div>
        <WidgetMetric
          :value="
            movement.day?.steps == null
              ? '—'
              : number.format(movement.day.steps)
          "
          unit="steps"
          :context="
            movement.historical
              ? 'Latest · ' + formatDay(movement.day!.day)
              : undefined
          "
        />
        <p v-if="average" class="widget-metric-label">{{ average }}</p>
      </div>
      <ChartInspection
        v-if="before.count"
        :points="chart.points"
        label="Daily steps"
        plot-selector=".home-movement-bars"
        class="home-movement-trend"
      >
        <div class="home-movement-plot">
          <ul class="home-movement-bars">
            <li
              v-for="(bar, index) in chart.bars"
              :key="bar.date"
              :class="{ 'is-current': index === chart.bars.length - 1 }"
              :data-chart-position="index"
              :aria-label="
                chart.points[index].label + ': ' + chart.points[index].values[0]
              "
            >
              <span
                v-if="bar.steps != null"
                :style="{ height: bar.height + '%' }"
              />
            </li>
          </ul>
          <span
            v-if="chart.average != null"
            class="home-movement-average"
            :style="{ bottom: chart.average + '%' }"
          />
        </div>
        <div class="home-movement-days" aria-hidden="true">
          <span
            v-for="(bar, index) in chart.bars"
            :key="bar.date"
            :class="{ 'is-current': index === chart.bars.length - 1 }"
            >{{ bar.letter }}</span
          >
        </div>
      </ChartInspection>
    </div>
    <WidgetState
      v-else-if="error"
      title="Unable to refresh movement"
      :description="error"
      icon="warning"
      action="Retry"
      @action="$emit('retry')"
    />
    <p v-else class="home-note">No activity recorded yet.</p>
  </WidgetCard>
</template>
