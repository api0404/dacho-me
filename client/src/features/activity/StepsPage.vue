<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, ref, watch } from "vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import { apiJson } from "../../shared/api";
import PageToolbar from "../../shared/PageToolbar.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import {
  completeDay,
  dayLabel,
  daysInRange,
  extendedNumber,
  observedHours,
  recentStepAverage,
  stepPeriods,
  type ActivityHistory,
} from "./model";
import "./activity.css";
const history = ref<ActivityHistory>();
const loading = ref(false),
  error = ref("");
const period = useViewPreference<"weekly" | "monthly">(
  "steps:period",
  "weekly",
  ["weekly", "monthly"],
);
const limit = ref(14);
const byDay = computed(
  () =>
    new Map(
      history.value?.days
        .filter((day) => observedHours(day) > 0)
        .map((day) => [day.day, day]),
    ),
);
const dates = computed(() =>
  history.value ? daysInRange(history.value.from, history.value.to) : [],
);
const bars = computed(() =>
  history.value ? stepPeriods(history.value, period.value).slice(-12) : [],
);
const max = computed(() =>
  Math.max(1, ...bars.value.map((bar) => bar.average ?? 0)),
);
const chart = ref<HTMLElement>();
// Narrow screens scroll the chart, so start at the most recent periods.
watch(
  [chart, bars],
  () => {
    if (chart.value) chart.value.scrollLeft = chart.value.scrollWidth;
  },
  { flush: "post" },
);
const weekLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const monthLabel = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  timeZone: "UTC",
});
const barLabel = (start: string) =>
  (period.value === "weekly" ? weekLabel : monthLabel).format(
    new Date(start + "T00:00:00Z"),
  );
const fmt = (n: number | null | undefined) =>
  n == null ? "—" : extendedNumber.format(n);
const refresh = useRecordRefresh({
  domains: ["activity"],
  isActive: () => location.pathname.startsWith("/training"),
  canRefresh: () => !loading.value,
  load,
});
async function load() {
  const capture = refresh.freshness.capture();
  loading.value = true;
  error.value = "";
  try {
    history.value = await apiJson<ActivityHistory>(
      "/activity/history?days=365",
    );
    refresh.freshness.markFresh(capture);
  } catch (cause) {
    error.value = errorMessage(cause, "Could not load steps.");
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>
<template>
  <div class="dashboard-stack">
    <PageToolbar title="Steps"
      ><button type="button" :disabled="loading" @click="load">
        Refresh
      </button></PageToolbar
    >
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <LoadingSkeleton v-if="loading && !history" label="Loading steps…" />
    <template v-if="history">
      <dl class="dashboard-stat-grid dashboard-stat-grid-pair">
        <div class="dashboard-stat">
          <dt>Today</dt>
          <dd>{{ fmt(byDay.get(history.to)?.steps) }}</dd>
          <small>Day in progress</small>
        </div>
        <div class="dashboard-stat">
          <dt>7-day average</dt>
          <dd>{{ fmt(recentStepAverage(history)) }}</dd>
          <small>Complete days only</small>
        </div>
      </dl>
      <section class="dashboard-panel dashboard-inset">
        <PageToolbar title="Average daily steps"
          ><select v-model="period" aria-label="Average period">
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select></PageToolbar
        >
        <div
          ref="chart"
          class="steps-period-chart"
          role="list"
          aria-label="Average daily steps by period"
          tabindex="0"
        >
          <div
            v-for="bar in bars"
            :key="bar.start"
            role="listitem"
            :aria-label="
              bar.start +
              ': ' +
              fmt(bar.average) +
              ' steps, ' +
              bar.count +
              ' complete days'
            "
            :title="
              bar.start + ': ' + fmt(bar.average) + ' (' + bar.count + ' days)'
            "
          >
            <span class="steps-bar-value">{{
              bar.average == null ? "—" : (bar.average / 1000).toFixed(1) + "k"
            }}</span>
            <div class="steps-bar-track">
              <span
                v-if="bar.average != null"
                :style="{ height: (bar.average / max) * 100 + '%' }"
              ></span>
            </div>
            <small>{{ barLabel(bar.start) }}</small>
          </div>
        </div>
        <p class="muted">
          Complete days only. Missing days excluded; today is not included in
          averages.
        </p>
      </section>
      <section class="dashboard-panel dashboard-inset">
        <PageToolbar title="Daily history" />
        <table class="steps-history">
          <thead>
            <tr>
              <th>Date</th>
              <th>Steps</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="day in dates.slice(0, limit)" :key="day">
              <td>{{ dayLabel(day) }}</td>
              <td>
                {{ fmt(byDay.get(day)?.steps)
                }}<small v-if="byDay.has(day) && !completeDay(byDay.get(day)!)">
                  · partial</small
                >
              </td>
            </tr>
          </tbody>
        </table>
        <button
          v-if="limit < dates.length"
          class="list-more"
          type="button"
          @click="limit += 30"
        >
          Show older days
        </button>
      </section>
    </template>
  </div>
</template>
