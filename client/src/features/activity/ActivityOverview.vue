<script setup lang="ts">
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import DateFilter from "../../shared/DateFilter.vue";
import DateToolbar from "../../shared/DateToolbar.vue";
import { computed, ref, watch } from "vue";
import { useViewState } from "../../shared/mobile/runtime";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import NotionAnalysisPrompt from "../../shared/NotionAnalysisPrompt.vue";
import { sessionLabel } from "../training/model";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import type { Session } from "../training/model";
import ActivityHeatmap from "./ActivityHeatmap.vue";
import ActivityHourly from "./ActivityHourly.vue";
import { average, completeDay, completeHours, dayLabel, daysInRange, extendedNumber, observedHours, trainingDays, type ActivityHistory } from "./model";
import "./activity.css";

const props = defineProps<{ sessions: Session[]; trainingAvailable: boolean }>();
const emit = defineEmits<{ available: [connected: boolean] }>();
const ranges = [7, 14, 30, 90, 180, 365];
const range = useViewState<number>("movement-range", 30);
const result = ref<ActivityHistory>();
const selected = useViewState<string>("movement-day", "");
const loading = ref(true);
const error = ref("");
let readVersion = 0;

const byDay = computed(() => new Map(result.value?.days.map(day => [day.day, day])));
const dates = computed(() => result.value ? daysInRange(result.value.from, result.value.to) : []);
const selection = computed(() => byDay.value.get(selected.value));
const fullDays = computed(() => (result.value?.days ?? []).filter(completeDay));
const workoutDays = computed(() => result.value && props.trainingAvailable ? trainingDays(props.sessions, result.value.timezone) : new Set<string>());
const withTraining = computed(() => fullDays.value.filter(day => workoutDays.value.has(day.day)));
const withoutTraining = computed(() => fullDays.value.filter(day => !workoutDays.value.has(day.day)));
const showNumber = (value: number | null | undefined) => value == null ? "—" : extendedNumber.format(value);

const refresh=useRecordRefresh({domains:["activity"],isActive:()=>location.pathname.startsWith("/training"),canRefresh:()=>!loading.value,load});
async function load() {
  const freshnessVersion=refresh.freshness.capture();
  const version = ++readVersion;
  loading.value = true;
  error.value = "";
  try {
    const response = await apiJson<ActivityHistory>("/activity/history?days=" + range.value);
    if (version !== readVersion) return;
    if (!selected.value || selected.value < response.from || selected.value > response.to)
      selected.value = response.days.at(-1)?.day ?? response.to;
    result.value = response;
    refresh.freshness.markFresh(freshnessVersion);
    emit("available", !!(response.connected && response.source));
  } catch (cause) {
    if (version !== readVersion) return;
    error.value = cause instanceof Error ? cause.message : "Could not load step history.";
    emit("available", false);
  } finally {
    if (version === readVersion) loading.value = false;
  }
}
watch(range, load, { immediate: true });
</script>

<template>
  <div class="activity-page dashboard-stack">
    <DateToolbar title="Daily steps"><DateFilter v-model="range" label="Date range" :options="ranges.map(value => ({ value, label: 'Last ' + value + ' days' }))" /><button type="button" :disabled="loading" @click="load">Refresh</button></DateToolbar>
    <LoadingSkeleton v-if="loading" layout="cards" label="Loading daily activity…" />
    <InlineNotice v-else-if="error" tone="error">{{ error }}</InlineNotice>
    <section v-else-if="result && (!result.connected || !result.source)" class="dashboard-panel dashboard-inset">
      <h3>Connect Apple Health</h3>
      <p class="muted">Set up a Daily Activity table in Notion and create a key for your iPhone Shortcut.</p>
      <a href="/training#activity-settings">Open Activity settings</a>
    </section>
    <template v-else-if="result">
      <p v-if="!result.days.length" class="muted">No steps received in this period. <a href="/training#activity-settings">Check sync settings</a>.</p>
      <dl class="activity-summary">
        <div class="dashboard-stat">
          <dt>{{ dayLabel(selected) }}</dt>
          <dd>{{ showNumber(selection?.steps) }}<small v-if="selection"> steps</small></dd>
          <small v-if="selection">{{ observedHours(selection) }} of {{ selection.buckets.length }} hours observed<span v-if="!completeDay(selection)"> · partial day</span></small>
          <small v-else>No observations</small>
        </div>
        <div class="dashboard-stat">
          <dt>Average daily steps</dt><dd>{{ showNumber(average(fullDays)) }}</dd>
          <small>{{ fullDays.length }} complete {{ fullDays.length === 1 ? 'day' : 'days' }}</small>
        </div>
        <div class="dashboard-stat">
          <dt>Days with observations</dt><dd>{{ result.days.length }} / {{ dates.length }}</dd>
          <small>{{ result.timezone }}</small>
        </div>
      </dl>

      <div class="activity-columns">
        <section class="dashboard-panel dashboard-inset activity-panel" aria-labelledby="activity-history-heading">
          <h3 id="activity-history-heading">Daily history</h3>
          <ul class="activity-history">
            <li v-for="day in dates" :key="day">
              <button type="button" :aria-pressed="day === selected" @click="selected = day">
                <span>{{ dayLabel(day) }} <AppIcon v-if="workoutDays.has(day)" name="training" :size="14" /></span>
                <span v-if="byDay.has(day)">
                  <strong>{{ showNumber(byDay.get(day)!.steps) }}</strong>
                  <small v-if="!completeDay(byDay.get(day)!)">Partial</small>
                </span>
                <small v-else>No data</small>
              </button>
              <div v-if="result && workoutDays.has(day)" class="activity-workout-links"><template v-for="session in sessions" :key="session.id"><a v-if="trainingDays([session], result.timezone).has(day)" :href="'/training?session=' + encodeURIComponent(session.id) + '#sessions'">{{ sessionLabel(session) }}</a></template></div>
            </li>
          </ul>
        </section>
        <section class="dashboard-panel dashboard-inset activity-panel" aria-labelledby="activity-hourly-heading">
          <h3 id="activity-hourly-heading">Hourly steps</h3>
          <p class="muted">{{ dayLabel(selected) }}<template v-if="selection"> · {{ completeHours(selection) }} of {{ selection.buckets.length }} hours complete</template></p>
          <ActivityHourly v-if="selection" :day="selection" :timezone="result.timezone" :sessions="sessions" />
          <p v-else class="muted">No observations for this date.</p>
        </section>
      </div>

      <section class="dashboard-panel dashboard-inset activity-panel" aria-labelledby="activity-heatmap-heading">
        <h3 id="activity-heatmap-heading">Weekday and hour</h3>
        <p class="muted">Average steps in complete hours during the selected range.</p>
        <ActivityHeatmap :days="result.days" :timezone="result.timezone" />
      </section>

      <section class="dashboard-panel dashboard-inset activity-panel" aria-labelledby="activity-training-heading">
        <h3 id="activity-training-heading">Training days compared</h3>
        <p v-if="!trainingAvailable" class="muted">A readable Training Log is needed to compare days.</p>
        <template v-else>
          <p class="muted">Only complete step days are included. Training days use sessions recorded in your Training Log.</p>
          <dl class="activity-summary activity-summary-pair">
            <div class="dashboard-stat"><dt>With logged training</dt><dd>{{ showNumber(average(withTraining)) }}</dd><small>{{ withTraining.length }} days</small></div>
            <div class="dashboard-stat"><dt>Without logged training</dt><dd>{{ showNumber(average(withoutTraining)) }}</dd><small>{{ withoutTraining.length }} days</small></div>
          </dl>
        </template>
      </section>
      <NotionAnalysisPrompt mode="activity" />
    </template>
  </div>
</template>
