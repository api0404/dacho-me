<script setup lang="ts">
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import { computed, ref, watch } from "vue";
import { useViewState } from "../../shared/mobile/runtime";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { sessionLabel } from "../training/model";
import type { Session } from "../training/model";
import ActivityHeatmap from "./ActivityHeatmap.vue";
import ActivityHourly from "./ActivityHourly.vue";
import {
  average,
  completeDay,
  completeHours,
  dayLabel,
  daysInRange,
  extendedNumber,
  observedHours,
  trainingDays,
  type ActivityHistory,
} from "./model";
import "./activity.css";

const props = defineProps<{
  sessions: Session[];
  trainingAvailable: boolean;
}>();
const emit = defineEmits<{ available: [connected: boolean] }>();
const ranges = [7, 14, 30, 90, 180, 365];
const range = useViewPreference("movement:history-range", 30, ranges);
const result = ref<ActivityHistory>();
const showAllHistory = ref(false);
const selected = useViewState<string>("movement-day", "");
const loading = ref(true);
const error = ref("");
let readVersion = 0;

const observedDays = computed(
  () => result.value?.days.filter((day) => observedHours(day) > 0) ?? [],
);
const byDay = computed(
  () => new Map(observedDays.value.map((day) => [day.day, day])),
);
const dates = computed(() =>
  result.value ? daysInRange(result.value.from, result.value.to) : [],
);
const historyDates = computed(() =>
  showAllHistory.value
    ? dates.value
    : dates.value.slice(
        Math.max(0, dates.value.indexOf(selected.value) - 3),
        Math.max(0, dates.value.indexOf(selected.value) - 3) + 7,
      ),
);
const selection = computed(() => byDay.value.get(selected.value));
const fullDays = computed(() => observedDays.value.filter(completeDay));
const workoutSessions = computed(() => {
  const groups = new Map<string, Session[]>();
  if (result.value && props.trainingAvailable)
    for (const session of props.sessions)
      for (const day of trainingDays([session], result.value.timezone))
        groups.set(day, [...(groups.get(day) ?? []), session]);
  return groups;
});
const workoutDays = computed(() => new Set(workoutSessions.value.keys()));
const withTraining = computed(() =>
  fullDays.value.filter((day) => workoutDays.value.has(day.day)),
);
const withoutTraining = computed(() =>
  fullDays.value.filter((day) => !workoutDays.value.has(day.day)),
);
const showNumber = (value: number | null | undefined) =>
  value == null ? "—" : extendedNumber.format(value);

const refresh = useRecordRefresh({
  domains: ["activity"],
  isActive: () => location.pathname.startsWith("/training"),
  canRefresh: () => !loading.value,
  load,
});
async function load() {
  const freshnessVersion = refresh.freshness.capture();
  const version = ++readVersion;
  loading.value = true;
  error.value = "";
  try {
    const response = await apiJson<ActivityHistory>(
      "/activity/history?days=" + range.value,
    );
    if (version !== readVersion) return;
    if (
      !selected.value ||
      selected.value < response.from ||
      selected.value > response.to
    )
      selected.value =
        response.days.filter((day) => observedHours(day) > 0).at(-1)?.day ??
        response.to;
    result.value = response;
    refresh.freshness.markFresh(freshnessVersion);
    emit("available", true);
  } catch (cause) {
    if (version !== readVersion) return;
    error.value =
      cause instanceof Error ? cause.message : "Could not load step history.";
    emit("available", false);
  } finally {
    if (version === readVersion) loading.value = false;
  }
}
watch(range, load, { immediate: true });
</script>

<template>
  <div class="activity-page dashboard-stack">
    <PageToolbar title="Daily steps"
      ><PeriodSelector
        v-model="range"
        label="Date range"
        :options="
          ranges.map((value) => ({ value, label: 'Last ' + value + ' days' }))
        "
        toolbar /><button
        type="button"
        class="toolbar-icon-button"
        aria-label="Refresh"
        title="Refresh"
        :disabled="loading"
        @click="load"
      >
        <AppIcon name="sync" :size="18" /></button
    ></PageToolbar>
    <LoadingSkeleton
      v-if="loading && !result"
      layout="cards"
      label="Loading daily activity…"
    />
    <InlineNotice v-else-if="error" tone="error">{{ error }}</InlineNotice>
    <template v-else-if="result">
      <p v-if="!result.days.length" class="muted">
        No steps received in this period.
        <a href="/training#activity-settings">Check sync settings</a>.
      </p>
      <dl
        class="activity-summary activity-movement-summary dashboard-stat-grid"
      >
        <div class="dashboard-stat dashboard-stat-primary">
          <dt>{{ dayLabel(selected) }}</dt>
          <dd>
            {{ showNumber(selection?.steps)
            }}<small v-if="selection"> steps</small>
          </dd>
          <small v-if="selection"
            >{{ observedHours(selection) }}/{{ selection.buckets.length }} hours
            synced</small
          >
          <small v-else>No data for this date</small>
        </div>
        <div class="dashboard-stat">
          <dt>Average daily steps</dt>
          <dd>{{ showNumber(average(fullDays)) }}</dd>
          <small
            >{{ fullDays.length }} complete
            {{ fullDays.length === 1 ? "day" : "days" }}</small
          >
        </div>
        <div class="dashboard-stat">
          <dt>Data coverage</dt>
          <dd>{{ observedDays.length }} / {{ dates.length }}</dd>
          <small
            >{{ fullDays.length }} complete
            {{ fullDays.length === 1 ? "day" : "days" }}</small
          >
        </div>
      </dl>

      <div
        class="activity-columns"
        :class="{ 'history-expanded': showAllHistory }"
      >
        <section
          class="dashboard-panel dashboard-inset activity-panel activity-calendar-panel"
          aria-labelledby="activity-history-heading"
        >
          <h3 id="activity-history-heading">Daily history</h3>
          <ul class="activity-calendar activity-history">
            <li
              v-for="day in historyDates"
              :key="day"
              :class="{
                'has-training': workoutDays.has(day),
                'is-selected': day === selected,
              }"
            >
              <button
                type="button"
                class="activity-date"
                :aria-pressed="day === selected"
                :aria-label="'Show activity for ' + dayLabel(day)"
                @click="selected = day"
              >
                <time :datetime="day">{{ dayLabel(day) }}</time>
              </button>
              <strong
                :aria-label="
                  byDay.has(day)
                    ? showNumber(byDay.get(day)!.steps) + ' steps'
                    : 'No step data'
                "
                >{{ showNumber(byDay.get(day)?.steps) }}</strong
              >
              <div class="activity-calendar-workouts">
                <template v-if="workoutDays.has(day)">
                  <a
                    v-for="session in workoutSessions.get(day)!.slice(0, 1)"
                    :key="session.id"
                    :href="
                      '/training?session=' +
                      encodeURIComponent(session.id) +
                      '#sessions'
                    "
                    :title="sessionLabel(session)"
                    >{{ sessionLabel(session) }}</a
                  >
                  <details v-if="workoutSessions.get(day)!.length > 1">
                    <summary>
                      {{ workoutSessions.get(day)!.length - 1 }} more
                    </summary>
                    <a
                      v-for="session in workoutSessions.get(day)!.slice(1)"
                      :key="session.id"
                      :href="
                        '/training?session=' +
                        encodeURIComponent(session.id) +
                        '#sessions'
                      "
                      >{{ sessionLabel(session) }}</a
                    >
                  </details>
                </template>
                <small v-else>—</small>
              </div>
            </li>
          </ul>
          <button
            v-if="dates.length > 7"
            type="button"
            class="activity-history-toggle"
            :aria-expanded="showAllHistory"
            @click="showAllHistory = !showAllHistory"
          >
            {{
              showAllHistory
                ? "Show fewer days"
                : "Show all " + dates.length + " days"
            }}
          </button>
        </section>
        <section
          class="dashboard-panel dashboard-inset activity-panel activity-hourly-panel"
          aria-labelledby="activity-hourly-heading"
        >
          <div class="dashboard-heading">
            <h3 id="activity-hourly-heading">Hourly steps</h3>
            <span>{{ result.timezone }}</span>
          </div>
          <p class="muted">
            {{ dayLabel(selected)
            }}<template v-if="selection">
              · {{ completeHours(selection) }} of
              {{ selection.buckets.length }} hours complete</template
            >
          </p>
          <ActivityHourly
            v-if="selection"
            :day="selection"
            :timezone="result.timezone"
            :sessions="sessions"
          />
          <p v-else class="muted">No observations for this date.</p>
        </section>
      </div>

      <section
        class="dashboard-panel dashboard-inset activity-panel"
        aria-labelledby="activity-heatmap-heading"
      >
        <h3 id="activity-heatmap-heading">Weekday and hour</h3>
        <p class="muted">Average steps · complete hours</p>
        <ActivityHeatmap :days="result.days" :timezone="result.timezone" />
      </section>

      <section
        class="dashboard-panel dashboard-inset activity-panel"
        aria-labelledby="activity-training-heading"
      >
        <h3 id="activity-training-heading">Training days compared</h3>
        <p v-if="!trainingAvailable" class="muted">
          A readable Training Log is needed to compare days.
        </p>
        <template v-else>
          <p class="muted">Average steps · complete days</p>
          <dl class="activity-summary activity-summary-pair">
            <div class="dashboard-stat">
              <dt>With logged training</dt>
              <dd>{{ showNumber(average(withTraining)) }}</dd>
              <small>{{ withTraining.length }} days</small>
            </div>
            <div class="dashboard-stat">
              <dt>Without logged training</dt>
              <dd>{{ showNumber(average(withoutTraining)) }}</dd>
              <small>{{ withoutTraining.length }} days</small>
            </div>
          </dl>
        </template>
      </section>
    </template>
  </div>
</template>
