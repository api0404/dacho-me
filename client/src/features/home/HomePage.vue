<script setup lang="ts">
import DateFilter from "../../shared/DateFilter.vue";
import DateToolbar from "../../shared/DateToolbar.vue";
import { computed, onActivated, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { activityShortcutUrl } from "../activity/shortcut";
import GoalsSummary from "../goals/GoalsSummary.vue";
import WeeklySummary from "./WeeklySummary.vue";
import HomeActions from "./HomeActions.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageHeader from "../../shared/PageHeader.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import { appGrants, appUser, loadAccess } from "../../shared/mobile/access";
import { signInUrl } from "../../shared/session";
import { today, formatDay, type Day, type Goals, type Settings, type Summary } from "../nutrition/types";
import { kgText, type Measurement, type WeightSettings } from "../weight/model";
import { average, completeDay, type ActivityHistory } from "../activity/model";
import { durationLabel, sessionLabel, type Analytics } from "../training/model";
import { dateAt, recordedDuration, trainingOverview, weightOverview, type ProgressSources } from "./model";
import "./home.css";

let currentDay = today();
const day = ref(currentDay);
function chooseDay(value: string) { if (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && value <= today()) day.value = value; }
const nutrition = ref<Day>();
const nutritionHistory = ref<Summary[]>([]);
const goals = ref<Goals>();
const nutritionSettings = ref<Settings>();
const measurements = ref<Measurement[]>();
const weightSettings = ref<WeightSettings>();
const activity = ref<ActivityHistory>();
const training = ref<Analytics>();
const loading = reactive<Record<string, boolean>>({});
const errors = reactive<Record<string, string>>({});
let revision = 0, refreshed = 0, reading = false;
const permitted = (module: keyof NonNullable<typeof appGrants.value>) => appUser.value?.role === "admin" || appGrants.value?.[module] === true;
const available = computed(() => ({ nutrition: permitted("nutrition"), weight: permitted("weight"), training: permitted("boostcamp") }));
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const count = (value: number | null | undefined) => value == null ? "—" : number.format(value);
const shortDate = (value: string) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(value + "T12:00:00Z"));
const completed = computed(() => !!nutrition.value && ["Vollständig", "Wahrscheinlich vollständig"].includes(nutrition.value.completeness));
const weight = computed(() => measurements.value ? weightOverview(measurements.value, day.value, weightSettings.value?.target) : null);
const activityDay = computed(() => activity.value?.days.find(item => item.day === day.value));
const completeActivity = computed(() => activity.value?.days.filter(item => item.day >= dateAt(day.value, -6) && item.day <= day.value && completeDay(item)) ?? []);
const activityAverage = computed(() => average(completeActivity.value));
const workout = computed(() => training.value ? trainingOverview(training.value, day.value) : null);
const workoutDuration = computed(() => workout.value ? recordedDuration(workout.value.logged) : null);
const trainingTitle = computed(() => workout.value?.logged.length ? workout.value.logged.map(sessionLabel).join(" · ") : workout.value?.planned.length ? workout.value.planned.map(item => item.name).join(" · ") : workout.value?.rest ? "Rest day" : "No session logged");

async function load() {
  reading = true;
  const version = ++revision, selectedDay = day.value;
  try { await loadAccess(); } catch { errors.connection = "Could not check your session. Reconnect and retry."; reading = false; return; }
  errors.connection = "";
  if (!appUser.value) { location.replace(signInUrl(true)); return; }
  async function card(key: string, read: () => Promise<() => void>) {
    loading[key] = true; errors[key] = "";
    try { const apply = await read(); if (version === revision) apply(); }
    catch (cause) { if (version === revision) errors[key] = cause instanceof Error ? cause.message : "Could not refresh this summary."; }
    finally { if (version === revision) loading[key] = false; }
  }
  await Promise.all([
    available.value.nutrition ? card("nutrition", async () => {
      const config = await apiJson<Settings>("/nutrition/settings");
      if (!config.connected || !config.sources) return () => { nutritionSettings.value = config; nutrition.value = undefined; goals.value = undefined; };
      const [log, targets] = await Promise.all([apiJson<Day>("/nutrition/day?date=" + selectedDay), apiJson<Goals>("/nutrition/goals")]);
      return () => { nutritionSettings.value = config; nutrition.value = log; goals.value = targets; };
    }) : Promise.resolve(),
    available.value.nutrition ? card("weeks", async () => {
      const config = await apiJson<Settings>("/nutrition/settings");
      if (!config.connected || !config.sources) return () => { nutritionHistory.value = []; };
      const data = await apiJson<{ days: Summary[] }>("/nutrition/history?days=98");
      return () => { nutritionHistory.value = data.days ?? []; };
    }) : Promise.resolve(),
    available.value.weight ? card("weight", async () => {
      const config = await apiJson<WeightSettings>("/weight/settings");
      if (!config.connected || !config.source) return () => { weightSettings.value = config; measurements.value = undefined; };
      const log = await apiJson<{ measurements: Measurement[] }>("/weight/measurements");
      return () => { weightSettings.value = config; measurements.value = log.measurements; };
    }) : Promise.resolve(),
    available.value.training ? card("training", async () => {
      const data = await apiJson<Analytics>("/training/analytics");
      return () => { training.value = data; };
    }) : Promise.resolve(),
    available.value.training ? card("activity", async () => {
      const days = Math.min(365, Math.max(98, Math.ceil((Date.parse(today()) - Date.parse(selectedDay)) / 86400000) + 7));
      const data = await apiJson<ActivityHistory>("/activity/history?days=" + days);
      return () => { activity.value = data; };
    }) : Promise.resolve(),
  ]);
  if (version === revision) { refreshed = Date.now(); reading = false; }
}
const progressSources = computed<ProgressSources>(() => ({
  nutritionDaily: available.value.nutrition && nutritionSettings.value?.connected ? nutritionSettings.value.sources?.daily : undefined,
  nutritionEntries: available.value.nutrition && nutritionSettings.value?.connected ? nutritionSettings.value.sources?.entries : undefined,
  nutritionGoals: available.value.nutrition && nutritionSettings.value?.connected ? nutritionSettings.value.sources?.goals : undefined,
  weight: available.value.weight && weightSettings.value?.connected ? weightSettings.value.source : undefined,
  activity: available.value.training && activity.value?.connected ? activity.value.source : undefined,
  trainingLog: available.value.training && training.value?.connected ? training.value.logSource : undefined,
  trainingPlan: available.value.training && training.value?.connected ? training.value.planSource : undefined,
}));
const canSyncActivity = computed(() => available.value.training && !!activityShortcutUrl.value &&
  (/iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent) || navigator.platform === "MacIntel"));
function launchActivityShortcut() {
  if (!canSyncActivity.value) return;
  awaitingActivityShortcut.value = true;
  location.assign(activityShortcutUrl.value);
}
async function afterSync() {
  window.dispatchEvent(new Event("dacho:clear-records"));
  await load();
}
const awaitingActivityShortcut = ref(false);
function activityShortcutReturned() {
  if (!awaitingActivityShortcut.value || document.hidden || location.pathname.replace(/\/$/, "") !== "/home") return;
  awaitingActivityShortcut.value = false;
  window.dispatchEvent(new Event("dacho:clear-records"));
  void load();
}
function resume() {
  if (location.pathname.replace(/\/$/, "") !== "/home" || document.hidden) return;
  const now = today();
  if (now !== currentDay) {
    currentDay = now;
    if (day.value !== now) { day.value = now; return; }
  }
  if (!reading && Date.now() - refreshed > 30_000) void load();
}
function changed(event: Event) { if (/^\/api\/(nutrition|weight|activity|boostcamp|training|goals)(?:\/|$)/.test((event as CustomEvent<{ path: string }>).detail.path)) refreshed = 0; }
watch(day, value => { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return; nutrition.value = undefined; void load(); });
onMounted(() => { window.addEventListener("focus", activityShortcutReturned); window.addEventListener("focus", resume); document.addEventListener("visibilitychange", activityShortcutReturned); document.addEventListener("visibilitychange", resume); void load(); window.addEventListener("dacho:resume", resume); window.addEventListener("dacho:data-changed", changed); });
onActivated(resume);
onUnmounted(() => { window.removeEventListener("focus", activityShortcutReturned); window.removeEventListener("focus", resume); document.removeEventListener("visibilitychange", activityShortcutReturned); document.removeEventListener("visibilitychange", resume); window.removeEventListener("dacho:resume", resume); window.removeEventListener("dacho:data-changed", changed); });
</script>
<template>
  <main class="home-page page-grid site-frame dashboard-page">
    <PageHeader title="Home" />
    <div class="page-body dashboard-stack">
      <DateToolbar class="home-today"><template #title><h2>{{ day === today() ? 'Today' : 'Daily overview' }}</h2></template><DateFilter :model-value="day" label="Overview date" :max="today()" @update:model-value="chooseDay" /></DateToolbar>
      <div class="home-cards">
        <article v-if="available.nutrition" class="home-card home-nutrition" :aria-busy="loading.nutrition">
          <a class="home-card-heading" :href="'/nutrition?date=' + day"><h3><AppIcon name="nutrition" />Nutrition</h3><AppIcon name="right" :size="18" /></a>
          <LoadingSkeleton v-if="loading.nutrition && !nutrition" :count="2" label="Loading daily intake…" />
          <template v-else-if="nutrition">
            <p class="home-calories"><strong>{{ count(nutrition.totals.kcal) }}</strong><span v-if="goals"> / {{ count(goals.kcal) }} kcal</span></p>
            <progress v-if="goals && nutrition.totals.kcal != null" :value="Math.min(nutrition.totals.kcal, goals.kcal)" :max="goals.kcal" aria-label="Calories against daily target"></progress>
            <dl class="home-macros"><div v-for="key in (['protein', 'carbs', 'fat'] as const)" :key="key"><dt>{{ { protein: 'Protein', carbs: 'Carbs', fat: 'Fat' }[key] }}</dt><dd>{{ count(nutrition.totals[key]) }} g</dd></div></dl>
            <p class="home-note">{{ !nutrition.count ? 'No food logged' : completed ? 'Day completed' : 'Day in progress' }}<span v-if="nutrition.partial"> · partial data</span></p>
          </template>
          <p v-else class="home-note">{{ errors.nutrition || (nutritionSettings ? 'Connect Nutrition in Settings.' : 'Summary unavailable.') }}</p>
          <p v-if="nutrition && errors.nutrition" class="home-note" role="status">Could not refresh · showing loaded data.</p>
          <a class="home-widget-action" :href="'/nutrition?date=' + today() + '&action=quick-add#today'"><AppIcon name="add" :size="16" />Add food</a>
        </article>
        <article v-if="available.weight" class="home-card home-weight" :aria-busy="loading.weight">
          <a class="home-card-heading" href="/weight"><h3><AppIcon name="weight" />Weight</h3><AppIcon name="right" :size="18" /></a>
          <LoadingSkeleton v-if="loading.weight && !weight" :count="2" label="Loading weight…" />
          <template v-else-if="weight?.latest">
            <p class="home-number">{{ kgText(weight.latest.kg) }} <small>kg</small></p>
            <svg v-if="weight.sparkline" class="home-sparkline" viewBox="0 0 220 60" preserveAspectRatio="none" role="img" aria-label="Recent weight measurements"><polyline :points="weight.sparkline" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
            <p class="home-note home-weight-date">Latest · {{ shortDate(weight.latest.day) }}</p>
            <p v-if="weightSettings?.target" class="home-note home-goal" :aria-label="weight.projectedDay ? kgText(weightSettings.target) + ' kg estimated on ' + formatDay(weight.projectedDay) : undefined"><span v-if="weight.projectedDay">Est. </span>{{ kgText(weightSettings.target) }} kg<span v-if="weight.projectedDay"> · {{ shortDate(weight.projectedDay) }}</span><span v-else> target</span></p>
          </template>
          <p v-else class="home-note">{{ errors.weight || (weightSettings?.source ? 'No weight recorded yet.' : 'Connect Weight in Settings.') }}</p>
          <p v-if="measurements && errors.weight" class="home-note" role="status">Could not refresh · showing loaded data.</p>
          <a class="home-widget-action" href="/weight?action=log#weight"><AppIcon name="add" :size="16" />Log weight</a>
        </article>
        <article v-if="available.training" class="home-card home-activity" :aria-busy="loading.activity">
          <a class="home-card-heading" href="/training#movement"><h3><AppIcon name="activity" />Movement</h3><AppIcon name="right" :size="18" /></a>
          <LoadingSkeleton v-if="loading.activity && !activity" :count="2" label="Loading activity…" />
          <template v-else-if="activity?.connected && activity.source">
            <p class="home-number">{{ count(activityDay?.steps) }}</p><p class="home-note">{{ activityDay ? (completeDay(activityDay) ? 'Steps recorded' : 'Steps so far · partial day') : 'No steps synced for this date' }}</p>
            <p class="home-note home-average">7-day avg. · {{ count(activityAverage) }}<br><small>{{ completeActivity.length }}/7 complete days</small></p>
          </template>
          <p v-else class="home-note">{{ errors.activity || 'Connect Daily Activity in Training settings.' }}</p>
          <p v-if="activity && errors.activity" class="home-note" role="status">Could not refresh · showing loaded data.</p>
          <a v-if="activityShortcutUrl" class="home-widget-action" :href="activityShortcutUrl" rel="external" @click="awaitingActivityShortcut = true">Sync activity <AppIcon name="external" :size="16" /></a>
          <a v-else class="home-widget-action" href="/training#activity-settings">Set up shortcut</a>
        </article>
        <article v-if="available.training" class="home-card home-training" :aria-busy="loading.training">
          <a class="home-card-heading" :href="workout?.logged.length === 1 ? '/training?session=' + encodeURIComponent(workout.logged[0].id) + '#sessions' : '/training#sessions'"><h3><AppIcon name="training" />Training</h3><AppIcon name="right" :size="18" /></a>
          <LoadingSkeleton v-if="loading.training && !training" :count="2" label="Loading training…" />
          <template v-else-if="training?.connected && training.logSource && workout && !training.logError">
            <p class="home-training-title">{{ trainingTitle }}</p>
            <p v-if="workoutDuration" class="home-note">{{ durationLabel(workoutDuration) }} recorded</p>
            <p v-if="workout.next" class="home-note">Next workout · {{ workout.next.name }} · {{ formatDay(workout.next.day) }}</p>
            <p v-else-if="!workout.logged.length && !workout.planned.length" class="home-note">No dated schedule available.</p>
            <ol class="home-week" aria-label="Workouts this week"><li v-for="(item, index) in workout.week" :key="item.day"><span>{{ ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index] }}</span><span class="home-day" :class="{ recorded: item.logged, future: item.future }" :aria-label="item.day + (item.logged ? ': workout logged' : ': no workout logged')"><AppIcon :name="item.logged ? 'check' : 'minus'" :size="14" /></span></li></ol>
          </template>
          <p v-else class="home-note">{{ errors.training || training?.logError || 'Connect your training log in Settings.' }}</p>
          <p v-if="training && errors.training" class="home-note" role="status">Could not refresh · showing loaded data.</p>
        </article>
      </div>
      <GoalsSummary v-if="available.weight || available.training" />
      <WeeklySummary v-if="available.nutrition || available.weight || available.training" :day="today()" :nutrition="nutritionHistory" :activity="activity?.days ?? []" :measurements="measurements ?? []" :sessions="training?.connected && training.logSource && !training.logError && !training.omitted ? training.sessions : undefined" :loading="!!(loading.weeks || loading.weight || loading.activity || loading.training)" :error="!!(errors.weeks || errors.weight || errors.activity || errors.training)" />
      <HomeActions
        :training="available.training ? training : undefined"
        :enabled="available.training"
        :refreshing="!!(loading.training || loading.nutrition || loading.weight || loading.activity || loading.weeks)"
        :nutrition-enabled="available.nutrition"
        :nutrition="day === today() ? nutrition : undefined"
        :is-today="day === today()"
        :sources="progressSources"
        :activity-shortcut="canSyncActivity"
        @synced="afterSync"
        @completed="afterSync"
        @activity-sync="launchActivityShortcut"
      />
      <p v-if="!available.nutrition && !available.weight && !available.training" class="muted">Open the account menu to access your enabled tools and settings.</p>
      <button v-if="Object.values(errors).some(Boolean)" type="button" @click="load">Retry summaries</button>
    </div>
  </main>
</template>
