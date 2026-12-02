<script setup lang="ts">
import DateFilter from "../../shared/DateFilter.vue";
import DateToolbar from "../../shared/DateToolbar.vue";
import { appUser } from "../../shared/mobile/access";
import { confirmBooking, pendingBooking } from "../../shared/pendingBooking";
import DecimalField from "../../shared/DecimalField.vue";
import { mobile, useViewState } from "../../shared/mobile/runtime";
import { toast } from "../../shared/mobile/toast";
import SectionHeading from "../../shared/SectionHeading.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { computed, nextTick, onMounted, onUnmounted, onActivated, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { navigate } from "../../shared/navigation";
import { useLocationUrl } from "../../shared/useLocationUrl";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import NotionAnalysisPrompt from "../../shared/NotionAnalysisPrompt.vue";
import { formatDay, today } from "../nutrition/types";
import BodySettings from "./BodySettings.vue";
import BodyMeasurements from "./BodyMeasurements.vue";
import WeightChart from "./WeightChart.vue";
import WeightSettingsPanel from "./WeightSettings.vue";
import { byDate, dailyValues, dayNumber, fitWeightTrend, kgText, projectTarget, projectWeight, projectionHorizons, ranges, rollingTrend, startOfRange, summary, DAY_MS,
  type Measurement, type ProjectionHorizon, type Range, type WeightSettings } from "./model";
import "../account/account.css";
import "./weight.css";

const props = defineProps<{ settingsOnly?: boolean }>();
const { url, follow } = useLocationUrl();
const view = computed(() => {
  if (props.settingsOnly) return "settings";
  const hash = url.value.hash.slice(1);
  const requested = hash === "weight" || hash === "body" || hash === "settings" ? hash : url.value.searchParams.get("view");
  return requested === "body" || requested === "settings" ? requested : "weight";
});
const showBody = computed(() => view.value === "body");
const showSettings = computed(() => view.value === "settings");
const bodyConfigured = ref(false);
const settings = ref<WeightSettings>();
const measurements = ref<Measurement[]>([]);
const omitted = ref(0);
const currentDay = ref(today());
const range = useViewState<Range>("range", "30D");
const horizon = useViewState<ProjectionHorizon | 0>("horizon", 0);
const kg = ref<number | null>(null);
const day = ref(currentDay.value);
const time = ref("");
const includeTime = ref(false);
const editing = ref<Measurement>();
const editingTarget = ref(false);
const target = ref(85);
const targetInput = ref<HTMLInputElement>();
const busy = ref(false);
const loading = ref(true);
const measurementsLoaded = ref(false);
const error = ref("");
const feedback = ref("");
let timer: ReturnType<typeof setInterval> | undefined;
let requestId = 0;
let booking: { key: string; id: string; storageKey?: string } | undefined;

const configured = computed(() => !!(settings.value?.source && settings.value.connected));
const ordered = computed(() => byDate(measurements.value.filter(entry => entry.day <= currentDay.value)));
const days = computed(() => dailyValues(ordered.value));
const now = computed(() => dayNumber(currentDay.value));
const latest = computed(() => ordered.value.at(-1));
const stats = computed(() => summary(days.value, now.value));
const start = computed(() => startOfRange(range.value, currentDay.value, ordered.value[0]?.day));
const shown = computed(() => ordered.value.filter(entry => dayNumber(entry.day) >= start.value));
const trend = computed(() => rollingTrend(days.value).filter(point => point.x >= start.value));
const fittedTrend = computed(() => fitWeightTrend(days.value, now.value));
const projection = computed(() => horizon.value && fittedTrend.value
  ? projectWeight(fittedTrend.value, now.value, horizon.value) : null);
const goalDate = computed(() => fittedTrend.value && settings.value
  ? projectTarget(fittedTrend.value, now.value, settings.value.target) : null);
const goalRate = computed(() => fittedTrend.value?.weeklyRate ?? stats.value.weekly);
const forecastDate = (value: number) => formatDay(new Date(Math.floor(value) * DAY_MS).toISOString().slice(0, 10));
const forecastRate = new Intl.NumberFormat(undefined, {
  signDisplay: "always", minimumFractionDigits: 1, maximumFractionDigits: 2,
});
const goalGap = computed(() => latest.value && settings.value ? settings.value.target - latest.value.kg : null);
const reversed = computed(() => [...ordered.value].reverse());
const weeklyLabel = computed(() => {
  const rate = stats.value.weekly;
  return rate === null ? "—" : (rate > 0 ? "+" : "") + kgText(Math.abs(rate) < 0.005 ? 0 : rate) + " kg";
});
const sourceNames: Record<string, string> = { Manuell: "Manual", "Smart-Waage": "Smart scale", ChatGPT: "ChatGPT", Import: "Import" };
const failure = (cause: unknown) => cause instanceof Error ? cause.message : "Could not update Weight.";

async function load(quiet = false, refreshSettings = false) {
  const request = ++requestId;
  if (!quiet) {
    loading.value = true;
    error.value = "";
  }
  if (day.value === currentDay.value && !kg.value) day.value = today();
  currentDay.value = today();
  try {
    if (!settings.value || refreshSettings) {
      const config = await apiJson<WeightSettings>("/weight/settings");
      if (request !== requestId) return;
      settings.value = config;
      target.value = config.target;
    }
    if (!configured.value) return;
    const result = await apiJson<{ measurements: Measurement[]; omitted: number }>("/weight/measurements");
    if (request !== requestId) return;
    measurements.value = result.measurements;
    measurementsLoaded.value = true;
    lastRefresh = Date.now();
    omitted.value = result.omitted;
    error.value = "";
  } catch (cause) {
    if (request === requestId) error.value = failure(cause);
  } finally {
    if (request === requestId) loading.value = false;
  }
}



async function add() {
  if (busy.value || kg.value === null || !configured.value) return;
  const values = { kg: kg.value, day: day.value, time: includeTime.value ? time.value : "" };
  const key = JSON.stringify(values);
  busy.value = true;
  if (booking?.key !== key) booking = { key, ...await pendingBooking("weight", values, appUser.value?.id) };
  feedback.value = "";
  error.value = "";
  try {
    ++requestId;
    loading.value = false;
    const created = await apiJson<Measurement>("/weight/measurements", {
      method: "POST", body: JSON.stringify({ ...values, booking: booking.id }),
    });
    if (!created?.id || !Number.isFinite(created.kg)) throw new Error("The save could not be confirmed. Refresh before retrying.");
    measurements.value = [...measurements.value.filter(entry => entry.id !== created.id), created];
    await confirmBooking(booking!);
    booking = undefined;
    if (kg.value === values.kg && time.value === values.time) { kg.value = null; time.value = ""; }
    feedback.value = "Measurement saved.";
  } catch (cause) { error.value = failure(cause); }
  finally { busy.value = false; }
}

async function edit() {
  if (!editing.value || busy.value) return;
  const entry = { ...editing.value };
  busy.value = true;
  error.value = "";
  feedback.value = "";
  try {
    ++requestId;
    loading.value = false;
    const saved = await apiJson<Measurement>("/weight/measurements/" + entry.id, { method: "PATCH", body: JSON.stringify(entry) });
    measurements.value = measurements.value.map(item => item.id === saved.id ? saved : item);
    editing.value = undefined;
    feedback.value = "Measurement updated.";
  } catch (cause) { error.value = failure(cause); }
  finally { busy.value = false; }
}

async function remove(entry: Measurement) {
  if (busy.value || !confirm("Remove the " + kgText(entry.kg) + " kg measurement from " + formatDay(entry.day) + "?")) return;
  busy.value = true;
  error.value = "";
  feedback.value = "";
  try {
    ++requestId;
    loading.value = false;
    await apiJson("/weight/measurements/" + entry.id + "?revision=" + encodeURIComponent(entry.revision), { method: "DELETE" });
    measurements.value = measurements.value.filter(item => item.id !== entry.id);
    if (editing.value?.id === entry.id) editing.value = undefined;
    feedback.value = "Measurement removed.";
  } catch (cause) { error.value = failure(cause); }
  finally { busy.value = false; }
}

async function openTarget() {
  if(settings.value?.goalsManaged){navigate("/goals");return;}
  target.value = settings.value?.target ?? 85;
  editingTarget.value = true;
  await nextTick();
  targetInput.value?.focus();
}

async function saveTarget() {
  if (!settings.value || busy.value) return;
  busy.value = true;
  error.value = "";
  feedback.value = "";
  try {
    const value = await apiJson<{ target: number }>("/weight/target", { method: "PUT", body: JSON.stringify({ target: target.value }) });
    settings.value.target = value.target;
    editingTarget.value = false;
    feedback.value = "Target updated.";
  } catch (cause) { error.value = failure(cause); }
  finally { busy.value = false; }
}

let lastRefresh = 0;
function goalsChanged(event:Event){if(/^\/api\/goals(?:\/|$)/.test((event as CustomEvent).detail?.path??""))lastRefresh=0;}

function refreshVisible() {
  if (Date.now() - lastRefresh < 30_000) return;
  if (location.pathname.replace(/\/$/, "") === "/weight" && view.value === "weight" && !document.hidden && !busy.value && !loading.value && !editing.value && configured.value) void load(true);
}
watch(feedback, value => { if (mobile.value && value) toast(value); });
onActivated(refreshVisible);
watch(view, next => {
  bodyConfigured.value = false;
  if (next === "weight") void load(false, true);
});
onMounted(() => {
  document.title = "Body";
  timer = setInterval(refreshVisible, 35_000);
  window.addEventListener("dacho:data-changed", goalsChanged);
  window.addEventListener("dacho:resume", refreshVisible);
  window.addEventListener("focus", refreshVisible);
  document.addEventListener("visibilitychange", refreshVisible);
  if (view.value === "weight") void load();
});
onUnmounted(() => {
  clearInterval(timer);
  window.removeEventListener("dacho:data-changed", goalsChanged);
  window.removeEventListener("dacho:resume", refreshVisible);
  window.removeEventListener("focus", refreshVisible);
  document.removeEventListener("visibilitychange", refreshVisible);
});

let handledQuickAction = "";
async function focusQuickAction() {
  if (url.value.searchParams.get("action") !== "log") { handledQuickAction = ""; return; }
  if (loading.value || view.value !== "weight" || handledQuickAction === url.value.href) return;
  await nextTick();
  const field = document.querySelector<HTMLInputElement>('.weight-add-form input[role="spinbutton"]');
  if (!field || location.pathname !== url.value.pathname || url.value.searchParams.get("action") !== "log") return;
  handledQuickAction = url.value.href;
  const clean = new URL(url.value.href);
  clean.searchParams.delete("action");
  navigate(clean.href, { replace: true, restore: true });
  requestAnimationFrame(() => { field.scrollIntoView({ block: "center" }); field.focus({ preventScroll: true }); });
}
watch([() => url.value.href, loading], focusQuickAction);
onActivated(() => { void focusQuickAction(); });
</script>

<template>
  <component :is="settingsOnly ? 'div' : 'main'" :class="{ 'settings-embedded': settingsOnly }" class="account-page dashboard-page weight-page page-grid site-frame">
    <PageHeader v-if="!settingsOnly" :title="settingsOnly ? 'Body settings' : 'Body'">
      <template #actions>
        <JsonExportButton v-if="showBody && bodyConfigured" key="body" scope="body" />
        <JsonExportButton v-else-if="view === 'weight' && configured" key="weight" scope="weight" />
      <a v-if="!settingsOnly" class="module-link" href="/more?settings=body">Settings</a></template>
    </PageHeader>
    <PageTabs v-if="!settingsOnly" class="weight-nav" label="Body">
      <a href="/weight#weight" :aria-current="view === 'weight' ? 'location' : undefined" @click="follow">Weight</a>
      <a href="/weight#body" :aria-current="showBody ? 'location' : undefined" @click="follow">Body measurements</a>
    </PageTabs>
    <div v-if="showSettings" class="page-body dashboard-stack">
      <WeightSettingsPanel />
      <BodySettings />
    </div>
    <BodyMeasurements v-else-if="showBody" @connection-change="bodyConfigured = $event" @navigate="follow" />
    <div v-else class="page-body">
      <DateToolbar v-if="configured"><DateFilter v-model="range" label="Chart range" :options="ranges.map(value => ({ value, label: ({ '7D': 'Last 7 days', '30D': 'Last 30 days', '90D': 'Last 90 days', '1Y': 'Last year', All: 'All time' })[value] }))" /></DateToolbar>
      <InlineNotice v-if="feedback && !mobile" class="weight-feedback">{{ feedback }}</InlineNotice>
      <InlineNotice v-if="error" class="weight-error" tone="error">{{ error }} <button type="button" @click="load()">Refresh</button></InlineNotice>
      <LoadingSkeleton v-if="loading && (!settings || (configured && !measurementsLoaded))"
        layout="chart" label="Loading weight tracking…" />
      <section v-else-if="!settings"><InlineNotice>Weight tracking is unavailable.</InlineNotice></section>

      <section v-else-if="!configured" class="dashboard-panel dashboard-inset">
        <h2>Connect Weight</h2><p><a href="/weight#settings" @click="follow">Connect your weight table in Settings</a> to begin logging.</p>
      </section>

      <template v-else>
        <section class="dashboard-panel weight-overview" aria-labelledby="weight-overview-heading">
          <div class="weight-overview-content">
            <SectionHeading heading-id="weight-overview-heading" title="Overview">

            </SectionHeading>
            <div class="weight-latest">
              <div><span>Latest weight</span><strong>{{ latest ? kgText(latest.kg) + " kg" : "—" }}</strong></div>
              <div v-if="latest" class="weight-date">
                <span v-if="latest.source" class="weight-source">{{ sourceNames[latest.source] ?? latest.source }}</span>
                <time :datetime="latest.stamp">{{ formatDay(latest.day) }}<template v-if="latest.time"> · {{ latest.time }}</template></time>
              </div>
            </div>
            <p v-if="!latest && !error" class="weight-empty-info">No measurements recorded yet.</p>
            <dl class="weight-stats">
              <div><dt>7-day average</dt><dd>{{ stats.average === null ? "—" : kgText(stats.average) + " kg" }}</dd></div>
              <div><dt>Est. weekly change</dt><dd>{{ weeklyLabel }}</dd></div>
              <div><dt>Target</dt><dd>{{ kgText(settings.target) }} kg <button type="button" class="weight-link" aria-label="Edit target weight" @click="openTarget">Edit</button></dd></div>
              <div><dt>{{ goalGap === null || goalGap === 0 ? "Difference to target" : goalGap > 0 ? "Below target" : "Above target" }}</dt>
                <dd>{{ goalGap === null ? "—" : kgText(Math.abs(goalGap)) + " kg" }}</dd></div>
            </dl>
            <form v-if="editingTarget" class="weight-target-form" @submit.prevent="saveTarget">
              <label>Target weight (kg)<input ref="targetInput" v-model.number="target" type="number" inputmode="decimal" min="1" max="1000" step="any" required></label>
              <button class="weight-primary" :disabled="busy">Save target</button>
              <button type="button" @click="editingTarget = false">Cancel</button>
            </form>
          </div>
          <div class="weight-log">
            <div class="dashboard-heading">
              <h2>Log weight</h2>
              <button class="weight-link" type="button" :aria-expanded="includeTime" aria-controls="weight-manual-time" @click="includeTime = !includeTime">{{ includeTime ? "Remove time" : "Add time" }}</button>
            </div>
            <form class="weight-log-form weight-add-form" :class="{ 'with-time': includeTime }" @submit.prevent="add">
              <label>Weight (kg)<DecimalField v-model="kg" min="1" max="1000" step="any" placeholder="kg" required /></label>
              <label>Date<input v-model="day" type="date" :max="currentDay" required></label>
              <label v-show="includeTime" id="weight-manual-time">Time (optional)<input v-model="time" type="time" :disabled="!includeTime"></label>
              <button type="submit" class="weight-primary" :disabled="busy || loading">{{ busy ? "Saving…" : "Add" }}</button>
            </form>
          </div>
          <div class="weight-target-projection" role="status">
            <div class="weight-target-projection-heading">
              <h3>Projected target date</h3>
              <span v-if="goalGap !== 0 && typeof goalDate === 'number'">Estimate</span>
            </div>
            <strong v-if="goalGap === 0">Goal reached</strong>
            <strong v-else-if="typeof goalDate === 'number'">{{ forecastDate(goalDate) }}</strong>
            <strong v-else>Estimate unavailable</strong>
            <p>Goal: {{ kgText(settings.target) }} kg<span v-if="goalRate !== null"> · Recent rate: {{ forecastRate.format(goalRate) }} kg/week</span></p>
            <p v-if="goalGap !== 0">
              <template v-if="typeof goalDate === 'number'">If the recent rate continues.</template>
              <template v-else-if="goalDate === 'away'">The recent trend is moving away from your goal.</template>
              <template v-else-if="goalDate === 'beyond'">At this rate, your goal is more than a year away.</template>
              <template v-else>A date needs a steady trend across at least seven weigh-in days over three weeks.</template>
            </p>
          </div>
        </section>

        <section class="dashboard-panel weight-trend" aria-labelledby="weight-trend-heading">
          <header class="dashboard-panel-header">
            <div class="dashboard-heading">
              <h2 id="weight-trend-heading">Weight trend</h2>

            </div>
          </header>
          <div class="weight-projection">
            <label><span id="weight-projection-label">Projection</span>
              <select v-model="horizon" aria-labelledby="weight-projection-label">
                <option :value="0">Off</option>
                <option v-for="days in projectionHorizons" :key="days" :value="days">{{ days }} days</option>
              </select>
            </label>
            <div v-if="horizon && !projection" class="weight-projection-note" role="status">
              Projection needs a steady recent trend with at least seven weigh-in days over three weeks.
            </div>
            <div v-else-if="projection" class="weight-projection-note" role="status">
              <strong>About {{ kgText(Math.round(projection[1].kg * 10) / 10) }} kg on {{ forecastDate(projection[1].x) }}</strong>
              <span class="weight-projection-caveat">Simple extrapolation of recent measurements. Actual weight may differ.</span>
            </div>
          </div>
          <WeightChart v-if="shown.length" :measurements="shown" :trend="trend" :start="start" :end="now + 1" :target="settings.target" :projection="projection ?? undefined" />
          <p v-else class="weight-empty-info">{{ measurements.length ? "No measurements in this range." : "Your trend will appear after you log your first measurement." }}</p>
          <p v-if="omitted" class="weight-empty-info">{{ omitted }} {{ omitted === 1 ? "measurement is" : "measurements are" }} missing a valid date or weight in Notion.</p>
        </section>

        <section class="dashboard-panel weight-history" aria-labelledby="weight-history-heading">
          <header class="dashboard-panel-header">
            <SectionHeading heading-id="weight-history-heading" title="Measurements"><span v-if="reversed.length">{{ reversed.length }} logged</span></SectionHeading>
          </header>
          <p v-if="!reversed.length" class="weight-empty-info">Measurements you log will appear here.</p>
          <div v-else class="weight-list-scroll" role="region" aria-label="Recorded measurements" tabindex="0">
            <ul>
              <li v-for="entry in reversed" :key="entry.id">
                <div class="weight-entry">
                  <div><strong>{{ kgText(entry.kg) }} kg</strong><small><time :datetime="entry.stamp">{{ formatDay(entry.day) }}<template v-if="entry.time"> · {{ entry.time }}</template></time><template v-if="entry.source"> · {{ sourceNames[entry.source] ?? entry.source }}</template></small></div>
                  <div class="actions">
                    <button type="button" class="weight-link" :aria-label="'Edit measurement ' + kgText(entry.kg) + ' kg'" :disabled="busy" @click="editing = { ...entry }">Edit</button>
                    <button type="button" class="weight-link danger" :aria-label="'Remove measurement ' + kgText(entry.kg) + ' kg'" :disabled="busy" @click="remove(entry)">Remove</button>
                  </div>
                </div>
                <form v-if="editing?.id === entry.id" class="weight-log-form with-time weight-edit" @submit.prevent="edit">
                  <label>Weight (kg)<DecimalField v-model="editing.kg" min="1" max="1000" step="any" required /></label>
                  <label>Date<input v-model="editing.day" type="date" :max="currentDay" required></label>
                  <label>Time (optional)<input v-model="editing.time" type="time"></label>
                  <div class="actions"><button type="submit" class="weight-primary" :disabled="busy">Save</button><button type="button" @click="editing = undefined">Cancel</button></div>
                </form>
              </li>
            </ul>
          </div>
        </section>
      </template>
    </div>
    <NotionAnalysisPrompt v-if="!showSettings && !showBody && configured"
      mode="weight" />
  </component>
</template>
