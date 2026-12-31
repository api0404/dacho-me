<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { formatDuration, formatNumber } from "../../shared/format";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import { settingsUrl } from "../../shared/settings";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import SleepNightForm from "./SleepNightForm.vue";
import {
  sleepChart,
  sleepHistory,
  sleepQualities,
  sleepRange,
  sleepStatistics,
  sleepWeeks,
  type SleepOverview,
} from "./sleep";
import "./activity.css";

const overview = ref<SleepOverview>(),
  loading = ref(false),
  error = ref(""),
  limit = ref(14);
const period = useViewPreference<"7" | "30" | "90">("sleep:period", "30", [
  "7",
  "30",
  "90",
]);
const periods = (["7", "30", "90"] as const).map((value) => ({
  value,
  label: "Last " + value + " nights",
}));
const nights = computed(() =>
  overview.value ? sleepHistory(overview.value, Number(period.value)) : [],
);
const statistics = computed(() => sleepStatistics(nights.value));
const chart = computed(() => sleepChart(nights.value.slice(0, limit.value)));
const weeks = computed(() =>
  overview.value ? sleepWeeks(overview.value) : [],
);
const longest = computed(() =>
  Math.max(1, ...weeks.value.map((week) => week.minutes ?? 0)),
);
const dayLabel = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const label = (format: Intl.DateTimeFormat, day: string) =>
  format.format(new Date(day + "T00:00:00Z"));
const duration = (minutes: number | null | undefined) =>
  formatDuration(minutes == null ? null : minutes * 60);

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
    overview.value = await apiJson<SleepOverview>("/activity/sleep?days=90");
    refresh.freshness.markFresh(capture);
  } catch (cause) {
    error.value = errorMessage(cause, "Could not load sleep.");
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>

<template>
  <div class="dashboard-stack">
    <PageToolbar title="Sleep"
      ><PeriodSelector
        v-if="nights.length"
        v-model="period"
        label="Sleep period"
        :options="periods"
        toolbar
      /><a class="module-link" :href="settingsUrl('sleep')"
        >Setup</a
      ></PageToolbar
    >
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="load">Retry</button></InlineNotice
    >
    <LoadingSkeleton v-if="loading && !overview" label="Loading sleep…" />
    <section
      v-if="overview && !nights.length"
      class="dashboard-panel dashboard-inset"
    >
      <h2>No nights yet</h2>
      <p class="muted">
        {{
          overview.lastSignal
            ? "Your iPhone is connected. The first night appears here tomorrow morning."
            : "Your iPhone can record when you last used it at night and first used it in the morning."
        }}
      </p>
      <a v-if="!overview.lastSignal" :href="settingsUrl('sleep')"
        >Set up your iPhone</a
      >
    </section>
    <template v-else-if="overview">
      <dl class="dashboard-stat-grid sleep-stats">
        <div class="dashboard-stat">
          <dt>Average sleep</dt>
          <dd>{{ duration(statistics.minutes) }}</dd>
          <small
            >{{ statistics.confirmed }} of {{ nights.length }} nights
            confirmed</small
          >
        </div>
        <div class="dashboard-stat">
          <dt>Usually asleep</dt>
          <dd>{{ statistics.bedtime ?? "—" }}</dd>
          <small v-if="statistics.variation != null"
            >Varies by {{ duration(statistics.variation) }}</small
          >
        </div>
        <div class="dashboard-stat">
          <dt>Usually awake</dt>
          <dd>{{ statistics.wake ?? "—" }}</dd>
        </div>
        <div class="dashboard-stat">
          <dt>Quality</dt>
          <dd>
            {{
              statistics.quality == null
                ? "—"
                : formatNumber(statistics.quality) + " / 5"
            }}
          </dd>
          <small>{{ statistics.rated }} rated</small>
        </div>
      </dl>
      <p class="muted sleep-note">
        Averages use confirmed nights only. Open a night to confirm or correct
        it.
      </p>
      <section class="dashboard-panel dashboard-inset">
        <PageToolbar title="Nights" />
        <p class="sleep-legend" aria-hidden="true">
          <span><i></i>Confirmed</span
          ><span><i class="sleep-estimated"></i>Estimated</span>
        </p>
        <div class="sleep-axis" aria-hidden="true">
          <div>
            <small
              v-for="tick in chart.ticks"
              :key="tick.label"
              :style="{ left: tick.position + '%' }"
              >{{ tick.label }}</small
            >
          </div>
        </div>
        <details
          v-for="{ night, times, bar } in chart.rows"
          :key="night.day"
          class="sleep-night"
        >
          <summary>
            <span class="sleep-night-day"
              >{{ label(dayLabel, night.day)
              }}<small v-if="night.confirmed?.quality">{{
                sleepQualities[night.confirmed.quality - 1]
              }}</small
              ><small v-else-if="!night.confirmed && night.estimate"
                >Estimated</small
              ></span
            >
            <span class="sleep-night-plot">
              <span class="sleep-track">
                <i
                  v-for="tick in chart.ticks"
                  :key="tick.label"
                  class="sleep-gridline"
                  :style="{ left: tick.position + '%' }"
                ></i>
                <span
                  v-if="bar"
                  class="sleep-bar"
                  :class="{ 'sleep-estimated': !night.confirmed }"
                  :style="{ left: bar.start + '%', width: bar.width + '%' }"
                ></span>
              </span>
              <small>{{ times ? sleepRange(times) : "No times" }}</small>
            </span>
            <strong>{{ duration(times?.minutes) }}</strong>
          </summary>
          <p v-if="night.confirmed && night.estimate" class="muted">
            Your phone estimated {{ sleepRange(night.estimate) }}.
          </p>
          <SleepNightForm :night="night" @saved="load" />
        </details>
        <button
          v-if="limit < nights.length"
          class="list-more"
          type="button"
          @click="limit += 30"
        >
          Show older nights
        </button>
      </section>
      <section v-if="weeks.length > 1" class="dashboard-panel dashboard-inset">
        <PageToolbar title="Average sleep by week" />
        <div
          class="sleep-weeks"
          role="list"
          aria-label="Average sleep by week"
          :style="{ '--weeks': weeks.length }"
        >
          <div
            v-for="week in weeks"
            :key="week.start"
            role="listitem"
            :title="
              'Week of ' +
              label(weekLabel, week.start) +
              ': ' +
              duration(week.minutes) +
              ', ' +
              week.count +
              ' nights'
            "
          >
            <span>{{
              week.minutes == null ? "—" : formatNumber(week.minutes / 60)
            }}</span>
            <div class="steps-bar-track">
              <span
                v-if="week.minutes != null"
                :style="{ height: (week.minutes / longest) * 100 + '%' }"
              ></span>
            </div>
            <small>{{ label(weekLabel, week.start) }}</small>
          </div>
        </div>
        <p class="muted">Hours per confirmed night, by week starting Monday.</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.sleep-stats {
  --stat-columns: 4;
}
.sleep-note {
  margin: 0;
}
.sleep-legend {
  display: flex;
  gap: 16px;
  margin: 8px 0;
  color: var(--muted);
  font-size: 0.8rem;
}
.sleep-legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.sleep-legend i {
  width: 18px;
}
.sleep-legend i,
.sleep-bar {
  box-sizing: border-box;
  height: 10px;
  border-radius: 4px;
  border: 1.5px solid var(--accent);
  background: var(--accent);
}
.sleep-legend .sleep-estimated,
.sleep-bar.sleep-estimated {
  background: transparent;
  border-style: dashed;
}
.sleep-axis,
.sleep-night summary {
  display: grid;
  grid-template-columns: 6.2rem minmax(0, 1fr) 4.4rem;
  gap: 12px;
}
.sleep-axis > div {
  grid-column: 2;
  position: relative;
  height: 1.2rem;
}
.sleep-axis small {
  position: absolute;
  transform: translateX(-50%);
  white-space: nowrap;
  color: var(--muted);
  font-size: 0.72rem;
  font-variant-numeric: tabular-nums;
}
.sleep-night {
  border-top: 1px solid var(--line);
}
.sleep-night summary {
  align-items: center;
  padding-block: 8px;
  cursor: pointer;
  list-style: none;
}
.sleep-night summary::-webkit-details-marker {
  display: none;
}
.sleep-night summary:hover {
  background: var(--panel-hover);
}
.sleep-night summary > strong {
  text-align: end;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.sleep-night small {
  display: block;
  color: var(--muted);
  font-size: 0.76rem;
}
.sleep-night[open] {
  padding-block-end: 12px;
}
.sleep-night > p {
  margin: 0 0 8px;
}
.sleep-night-plot {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.sleep-night-plot > small {
  font-variant-numeric: tabular-nums;
}
.sleep-track {
  position: relative;
  height: 14px;
}
.sleep-gridline {
  position: absolute;
  inset-block: 0;
  width: 1px;
  background: var(--line);
}
.sleep-bar {
  position: absolute;
  top: 2px;
}
.sleep-weeks {
  display: grid;
  grid-template-columns: repeat(var(--weeks), minmax(0, 4rem));
  gap: 4px;
  margin-block: 16px;
}
.sleep-weeks > div {
  display: grid;
  grid-template-rows: auto 100px auto;
  align-content: start;
  gap: 5px;
  min-width: 0;
  text-align: center;
  font-size: 0.72rem;
}
.sleep-weeks small {
  color: var(--muted);
  font-size: 0.66rem;
  line-height: 1.2;
}
@media (max-width: 600px) {
  .sleep-stats {
    --stat-columns: 2;
  }
  .sleep-axis,
  .sleep-night summary {
    grid-template-columns: 5.4rem minmax(0, 1fr) 4rem;
    gap: 8px;
  }
  .sleep-night summary {
    font-size: 0.9rem;
  }
}
</style>
