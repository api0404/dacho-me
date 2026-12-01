<script setup lang="ts">
import DateFilter from "../../shared/DateFilter.vue";
import DateToolbar from "../../shared/DateToolbar.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { navigate } from "../../shared/navigation";
import { useViewState } from "../../shared/mobile/runtime";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { computed, defineAsyncComponent, nextTick, onMounted, onActivated, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import NotionAnalysisPrompt from "../../shared/NotionAnalysisPrompt.vue";
import { useLocationUrl } from "../../shared/useLocationUrl";
import ActivityOverview from "../activity/ActivityOverview.vue";
import ActivitySettings from "../activity/ActivitySettings.vue";
import TrainingChart from "./TrainingChart.vue";
import SetTable from "./SetTable.vue";
import {
  bestPoint, dateLabel, durationLabel, eligible, exerciseHistory, latestSetImprovements, loadType, metricLabel, metricUnit, number,
  periodStart, programNote, progression, referenceValues, sessionDay, sessionLabel, sessionTime, setLabel,
  targetLabel, type Analytics, type Exercise, type History, type Metric, type SetEntry, type TrainingSettings,
} from "./model";
import "./training.css";

const SyncStatus = defineAsyncComponent(() => import("../boostcamp/BoostcampPage.vue"));
const SyncControls = defineAsyncComponent(() => import("../boostcamp/BoostcampSettings.vue"));
const { url, follow } = useLocationUrl();
const tabs = ["Overview", "Program", "Sessions", "Exercises", "Activity", "Settings"] as const;
type Tab = typeof tabs[number];
const settingsAnchors = new Set(["#sync-heading", "#training-notion", "#boostcamp", "#training-sync", "#activity-settings"]);
const active = computed(() => {
  const current = url.value;
  return tabs.find(tab => current.searchParams.get("view") === tab.toLowerCase())
    ?? tabs.find(tab => current.hash === "#" + tab.toLowerCase())
    ?? (current.pathname.replace(/\/$/, "") === "/training/settings" ? "Settings" : undefined)
    ?? (settingsAnchors.has(current.hash) ? "Settings" : undefined)
    ?? "Overview";
});
const settings = computed(() => active.value === "Settings");
const href = (tab: Tab, query = "") => "/training" + (query || (tab === "Sessions" && openSession.value ? "?session=" + encodeURIComponent(openSession.value) : tab === "Exercises" && seriesId.value ? "?exercise=" + encodeURIComponent(seriesId.value) : "")) + "#" + tab.toLowerCase();
const sessionHref = (id: string) => href("Sessions", "?session=" + encodeURIComponent(id));
const exerciseHref = (id: string) => href("Exercises", "?exercise=" + encodeURIComponent(id));
const programHref = (day: string) => href("Program", "?day=" + encodeURIComponent(day));
const data = ref<Analytics>();
const programDay = computed(() => {
  if (active.value !== "Program") return;
  return url.value.searchParams.get("day") ?? data.value?.program.days.find(
    day => url.value.hash === "#" + encodeURIComponent(day.name),
  )?.name;
});
const config = ref<TrainingSettings>();
const exportSource = computed(() => settings.value ? config.value : data.value);
const activityAvailable = ref(false);
const planSource = ref("");
const logSource = ref("");
const syncRevision = ref(0);
const settingsMessage = ref("");
const error = ref("");
const busy = ref(false);
const seriesId = ref("");
const metric = useViewState<Metric>("metric", "load");
const dateRange = useViewState("date-range", 0);
const referenceChoice = ref<number>();
const compareDays = ref(false);
const openSession = ref("");
const search = useViewState("search", "");
const limit = ref(15);

const sessions = computed(() => data.value?.sessions ?? []);
const series = computed(() => exerciseHistory(sessions.value));
const seriesLabels = computed(() => {
  const names = new Map<string, History[]>();
  for (const item of series.value) {
    const key = JSON.stringify([item.name, item.mode, item.perSide]);
    const group = names.get(key) ?? [];
    group.push(item);
    names.set(key, group);
  }
  const labels = new Map<string, string>();
  for (const group of names.values()) group.forEach((item, i) => {
    const variant = group.length > 1 ? ` ${i + 1}` : "";
    const count = item.entries.length;
    labels.set(item.id, `${item.name} · ${loadType(item.mode)}${variant}${item.perSide ? " / side" : ""} · ${count} ${count === 1 ? "session" : "sessions"}`);
  });
  return labels;
});
const seriesOption = (item: History) => seriesLabels.value.get(item.id);
const usableSeries = computed(() => series.value.filter(item => eligible(item).length));
const focused = computed(() => {
  const available = active.value === "Exercises" ? series.value : usableSeries.value;
  return available.find(item => item.id === seriesId.value)
    ?? [...available].sort((a,b) => Number(b.mode === "barbell") - Number(a.mode === "barbell") || b.entries.length - a.entries.length)[0];
});
const recentWeek = computed(() => {
  const start = periodStart(7), end = periodStart(1);
  return sessions.value.filter(session => {
    const date = sessionDay(session);
    return date && date >= start && date <= end;
  });
});
const timedSessions = computed(() => recentWeek.value.filter(session => session.durationSeconds != null));
const recentDuration = computed(() => timedSessions.value.reduce((sum, session) => sum + session.durationSeconds!, 0));
const recentSets = computed(() => recentWeek.value.reduce((sum, session) => sum + session.count, 0));
const updatedPlan = computed(() => data.value?.program.versions.filter(version => /^\d{4}-\d{2}-\d{2}$/.test(version)
  && Number.isFinite(Date.parse(version))).sort().at(-1));
const comparison = computed(() => latestSetImprovements(sessions.value, series.value));
const improvementIndex = ref(0);
const selectedImprovement = computed(() => comparison.value.improvements[improvementIndex.value]);
function moveImprovement(direction: number) {
  const count = comparison.value.improvements.length;
  improvementIndex.value = (improvementIndex.value + direction + count) % count;
}
const improvementPercent = new Intl.NumberFormat(undefined, { style: "percent", signDisplay: "always", maximumFractionDigits: 2 });
const comparedSetLabel = (set: SetEntry, exercise: Exercise) => {
  const reps = `${number(set.reps)} reps${exercise.perSide ? " / side" : ""}`;
  const load = setLabel(set, exercise.mode);
  return exercise.mode === "bodyweight" ? `${reps} at bodyweight` : `${load} × ${reps}`;
};
const filteredHistory = computed(() => {
  if (!focused.value) return undefined;
  const start = dateRange.value ? periodStart(dateRange.value) : null;
  const end = periodStart(1);
  return {
    ...focused.value,
    entries: focused.value.entries.filter(({ session }) => {
      if (!start) return true;
      const day = sessionDay(session);
      return !!day && day >= start && day <= end;
    }),
  };
});
const metrics = computed(() => filteredHistory.value ? eligible(filteredHistory.value) : []);
const currentMetric = computed(() => metrics.value.includes(metric.value) ? metric.value : metrics.value[0]);
const referenceField = computed(() => {
  if (currentMetric.value === "load") return "reps";
  if (currentMetric.value === "reps" && focused.value?.mode !== "bodyweight") return "load";
});
const references = computed(() => filteredHistory.value && referenceField.value
  ? referenceValues(filteredHistory.value, referenceField.value) : []);
const reference = computed(() => {
  if (referenceChoice.value === 0 && currentMetric.value === "load") return undefined;
  return referenceChoice.value !== undefined && references.value.includes(referenceChoice.value)
    ? referenceChoice.value : references.value[0];
});
const points = computed(() => filteredHistory.value && currentMetric.value
  ? progression(filteredHistory.value, currentMetric.value, reference.value) : []);
const lowerIsBetter = computed(() => currentMetric.value === "load" && focused.value?.mode === "assisted");
const volumeMetric = computed(() => currentMetric.value === "sets" || currentMetric.value === "volume");
const comparable = computed(() => !volumeMetric.value && (!referenceField.value || reference.value !== undefined));
const best = computed(() => comparable.value ? bestPoint(points.value, lowerIsBetter.value) : undefined);
const first = computed(() => points.value[0]);
const last = computed(() => points.value.at(-1));
const splitComparison = computed(() => {
  if (!filteredHistory.value || !currentMetric.value || !comparable.value) return [];
  const history = filteredHistory.value;
  const days = new Map<string, History["entries"]>();
  for (const entry of history.entries) {
    const { split, inferred } = entry.session;
    if (split && !inferred) {
      const entries = days.get(split) ?? [];
      entries.push(entry);
      days.set(split, entries);
    }
  }
  return [...days].flatMap(([name, entries]) => {
    const measured = progression({ ...history, entries }, currentMetric.value!, reference.value);
    const best = bestPoint(measured, lowerIsBetter.value);
    return best ? [{ name, best, count: measured.length }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name));
});
function setMetric(event: Event) {
  metric.value = (event.target as HTMLSelectElement).value as Metric;
  referenceChoice.value = undefined;
}
const selected = computed(() => sessions.value.find(item => item.id === openSession.value));
const visibleSessions = computed(() => {
  const q = search.value.trim().toLocaleLowerCase();
  const filtered = q ? sessions.value.filter(session => [
    sessionLabel(session), session.day, session.title, session.program, ...session.exercises.map(exercise => exercise.name),
  ].some(value => value?.toLocaleLowerCase().includes(q))) : sessions.value;
  const page = filtered.slice(0, limit.value);
  return {
    more: filtered.length > limit.value,
    outsideFilter: !!q && !!selected.value && !filtered.includes(selected.value),
    items: selected.value && !page.includes(selected.value) ? [...page, selected.value] : page,
  };
});
function toggleSession(id: string) {
  openSession.value = openSession.value === id ? "" : id;
  const target = new URL(location.href);
  if (openSession.value) target.searchParams.set("session", openSession.value);
  else target.searchParams.delete("session");
  navigate(target.href, { restore: true });
}
function choose(event: Event) {
  seriesId.value = (event.target as HTMLSelectElement).value;
  navigate(exerciseHref(seriesId.value), { replace: true, restore: true });
  referenceChoice.value = undefined;
  compareDays.value = false;
  limit.value = 15;
}
let readVersion = 0;
let lastRead = 0;
async function load(force = false) {
  if (!force && !settings.value && data.value && Date.now() - lastRead < 90_000) return;
  const version = ++readVersion;
  error.value = "";
  try {
    if (settings.value) {
      const result = await apiJson<TrainingSettings>("/training/settings");
      if (version !== readVersion) return;
      config.value = result;
      planSource.value = result.planSource ?? "";
      logSource.value = result.logSource ?? "";
    } else {
      const result = await apiJson<Analytics>("/training/analytics");
      if (version !== readVersion) return;
      data.value = result;
      lastRead = Date.now();
    }
  } catch (cause) {
    if (version === readVersion) error.value = cause instanceof Error ? cause.message : "Could not load Training.";
  }
}
async function saveLog() {
  busy.value = true;
  error.value = "";
  settingsMessage.value = "";
  try {
    const result = await apiJson<{ dataSource: string }>("/boostcamp/notion", {
      method: "PUT", body: JSON.stringify({ dataSource: logSource.value }),
    });
    logSource.value = result.dataSource;
    if (config.value) config.value.logSource = result.dataSource;
    syncRevision.value++;
    settingsMessage.value = "Training log saved.";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not save the training log.";
  } finally { busy.value = false; }
}
async function savePlan() {
  busy.value = true;
  error.value = "";
  settingsMessage.value = "";
  try {
    config.value = await apiJson<TrainingSettings>("/training/settings", {
      method: "PUT", body: JSON.stringify({ source: planSource.value || null }),
    });
    planSource.value = config.value.planSource ?? "";
    settingsMessage.value = config.value.planSource ? "Training plan saved." : "Training plan disconnected.";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not save the training plan.";
  } finally { busy.value = false; }
}
watch([
  active,
  () => url.value.searchParams.get("exercise"),
  () => url.value.searchParams.get("session"),
  () => url.value.searchParams.get("day"),
], ([, exercise, session]) => {
  if (exercise) seriesId.value = exercise;
  if (active.value === "Sessions") openSession.value = session ?? "";
  limit.value = 15;
  referenceChoice.value = undefined;
  compareDays.value = false;
  improvementIndex.value = 0;
  settingsMessage.value = "";
  void load();
}, { immediate: true });
watch([data, programDay], ([, day]) => {
  if (day) document.getElementById(day)?.scrollIntoView();
}, { flush: "post" });
async function showActivitySettings() {
  if (url.value.hash !== "#activity-settings") return;
  await nextTick();
  document.getElementById("activity-settings")?.scrollIntoView();
}
watch(() => url.value.hash, showActivitySettings);
watch(data, () => { lastRead = Date.now(); });
function invalidateTraining(event: Event) {
  const path = (event as CustomEvent<{ path: string }>).detail.path;
  if (path.startsWith("/api/training/") || path.startsWith("/api/boostcamp/")) lastRead = 0;
}
function resumeTraining() {
  if (location.pathname.startsWith("/training") && !document.hidden && !busy.value && !settings.value && Date.now() - lastRead > 30_000) void load(true);
}
onActivated(resumeTraining);
onMounted(() => {
  window.addEventListener("dacho:resume", resumeTraining);
  window.addEventListener("dacho:data-changed", invalidateTraining);
  document.title = "Training";
  void showActivitySettings();
});
onUnmounted(() => { window.removeEventListener("dacho:resume", resumeTraining); window.removeEventListener("dacho:data-changed", invalidateTraining); });
</script>

<template>
  <main class="training-page account-page dashboard-page page-grid site-frame">
    <PageHeader title="Training">
      <template #actions>
        <JsonExportButton v-if="active === 'Activity' && activityAvailable" key="activity" scope="activity" />
        <JsonExportButton v-else-if="active !== 'Activity' && exportSource?.connected && (exportSource.logSource || exportSource.planSource)"
          key="training" scope="training" />
      </template>
    </PageHeader>
    <PageTabs class="training-tabs" label="Training">
      <a v-for="tab in tabs" :key="tab" :href="href(tab)" :aria-current="active === tab ? 'location' : undefined" @click="follow">{{ tab }}</a>
    </PageTabs>
    <div class="page-body dashboard-stack">
      <DateToolbar v-if="active === 'Exercises' && focused" title="Exercise analysis"><DateFilter v-model="dateRange" label="Date range" :options="[{ value: 0, label: 'All time' }, { value: 30, label: 'Last 30 days' }, { value: 90, label: 'Last 90 days' }, { value: 365, label: 'Last year' }]" @update:model-value="limit = 15; referenceChoice = undefined" /></DateToolbar>
      <template v-if="settings">
        <Suspense>
          <SyncStatus :key="syncRevision" />
          <template #fallback><LoadingSkeleton layout="cards" label="Loading sync status…" /></template>
        </Suspense>
        <section id="training-notion" class="dashboard-panel dashboard-inset">
          <div class="training-section-title"><h2>Notion data sources</h2><a href="/account#notion-connection">Manage Notion connection</a></div>
          <LoadingSkeleton v-if="!config && !error" layout="form" :count="2" label="Loading Training settings…" />
          <p v-if="config" class="muted">Share your plan and training log with the connected Notion integration.</p>
          <form v-if="config" class="training-plan-form" @submit.prevent="saveLog">
            <label>Training log data source ID<input v-model.trim="logSource" maxlength="36" autocomplete="off" required></label>
            <div class="actions"><button :disabled="busy || !config.connected">Save training log</button></div>
          </form>
          <form v-if="config" class="training-plan-form" @submit.prevent="savePlan">
            <label>Plan data source ID<input v-model.trim="planSource" placeholder="Notion data source ID" maxlength="36" autocomplete="off"></label>
            <div class="actions"><button :disabled="busy || (!config.connected && !!planSource)">Save plan source</button></div>
          </form>
          <InlineNotice v-if="settingsMessage">{{ settingsMessage }}</InlineNotice>
          <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
        </section>
        <Suspense>
          <SyncControls status-href="#sync-heading" />
          <template #fallback><LoadingSkeleton layout="form" label="Loading sync controls…" /></template>
        </Suspense>
        <ActivitySettings />
      </template>
      <ActivityOverview v-else-if="active === 'Activity'" :sessions="sessions" :training-available="!!(data?.connected && data.logSource && !data.logError)"
        @available="activityAvailable = $event" />
      <InlineNotice v-else-if="error" tone="error">{{ error }} <button type="button" @click="load(true)">Retry</button></InlineNotice>
      <LoadingSkeleton v-else-if="!data" :layout="active === 'Sessions' ? 'list' : active === 'Exercises' ? 'chart' : 'cards'"
        label="Loading training data…" />
      <template v-else>
        <section v-if="!data.connected || !data.logSource || !data.planSource || data.logError || data.planError" class="dashboard-stat training-source-note">
          <p v-if="!data.connected || !data.logSource"><a href="/account#notion-connection">Set up a Notion training log</a> to see training history.</p>
          <p v-if="!data.planSource"><a :href="href('Settings')" @click="follow">Set up the Notion training plan</a> to see the split and targets.</p>
          <InlineNotice v-if="data.logError" tone="error">{{ data.logError }}</InlineNotice>
          <InlineNotice v-if="data.planError" tone="error">{{ data.planError }}</InlineNotice>
        </section>

        <dl v-if="active === 'Overview'" class="training-summary">
          <div><dt>Past 7 days</dt><dd>{{ data.logError || !data.connected || !data.logSource ? '—' : recentWeek.length }}<small>sessions logged</small></dd></div>
          <div><dt>Past 7 days</dt><dd>{{ data.logError || !data.connected || !data.logSource ? '—' : recentSets }}<small>working sets logged</small></dd></div>
          <div><dt>Past 7 days</dt><dd>{{ data.logError || !timedSessions.length ? '—' : durationLabel(recentDuration) }}<small>training time · {{ timedSessions.length }}/{{ recentWeek.length }} sessions recorded</small></dd></div>
          <div><dt>Weekly plan</dt><dd>{{ number(data.program.sets) }}<small>planned sets<span v-if="data.program.days.length"> · {{ data.program.days.length }} days</span></small></dd></div>
        </dl>

        <section v-if="active === 'Overview' && sessions.length" class="dashboard-panel dashboard-inset training-preview" aria-labelledby="top-sets-heading">
          <div class="training-section-title">
            <h2 id="top-sets-heading">Recent top sets</h2>
            <div v-if="selectedImprovement" class="training-preview-meta">
              <span v-if="comparison.improvements.length > 1" class="training-preview-position">{{ improvementIndex + 1 }} / {{ comparison.improvements.length }}</span>
              <a :href="exerciseHref(selectedImprovement.exercise.series)" @click="follow">Analyze exercise</a>
            </div>
          </div>
          <div v-if="selectedImprovement" class="training-set-layout" :class="{ 'has-arrows': comparison.improvements.length > 1 }">
            <button v-if="comparison.improvements.length > 1" class="training-set-arrow" type="button"
              aria-label="Previous improved set" @click="moveImprovement(-1)"><AppIcon name="back" :size="18" /></button>
            <div class="training-set-comparison" aria-live="polite" aria-atomic="true">
              <p class="training-preview-label"><strong>{{ selectedImprovement.exercise.name }} · Set {{ selectedImprovement.order }}</strong></p>
              <p class="training-preview-label">
                <strong>{{ comparedSetLabel(selectedImprovement.current, selectedImprovement.exercise) }}</strong>
                · {{ improvementPercent.format(selectedImprovement.change) }} {{ selectedImprovement.metric }}
              </p>
              <p class="training-preview-label muted">
                Previously {{ comparedSetLabel(selectedImprovement.previous, selectedImprovement.exercise) }}
                on <a :href="sessionHref(selectedImprovement.previousSession.id)" @click="follow">{{ dateLabel(sessionDay(selectedImprovement.previousSession)) }}</a>
              </p>
            </div>
            <button v-if="comparison.improvements.length > 1" class="training-set-arrow" type="button"
              aria-label="Next improved set" @click="moveImprovement(1)"><AppIcon name="right" :size="18" /></button>
          </div>
          <p v-else class="training-preview-label training-preview-empty muted">
            {{ comparison.compared ? 'No set improved in the latest workout.' : 'No comparable sets from a previous workout yet.' }}
          </p>
        </section>

        <section v-if="active === 'Exercises'" class="dashboard-panel dashboard-inset training-progression">
          <h2 class="visually-hidden">Exercise progression</h2>
          <div v-if="focused" class="training-filters">
            <label>Exercise
              <select :value="focused.id" @change="choose">
                <option v-for="item in series" :key="item.id" :value="item.id">{{ seriesOption(item) }}</option>
              </select>
            </label>
            <label v-if="currentMetric">Measure
              <select :value="currentMetric" @change="setMetric">
                <option v-for="option in metrics" :key="option" :value="option">{{ metricLabel(focused.mode, option) }}</option>
              </select>
            </label>
            <label v-if="references.length">{{ referenceField === 'reps' ? 'Reps per set' : 'Logged load' }}
              <select :value="reference ?? 0" @change="referenceChoice = Number(($event.target as HTMLSelectElement).value)">
                <option v-if="currentMetric === 'load'" :value="0">Any reps</option>
                <option v-for="value in references" :key="value" :value="value">{{ number(value) }}{{ referenceField === 'load' ? ' kg' : '' }}</option>
              </select>
            </label>
          </div>
          <template v-if="focused">
            <TrainingChart v-if="points.length && currentMetric" :key="focused.id + currentMetric" :points="points" :unit="metricUnit(currentMetric)" :label="metricLabel(focused.mode, currentMetric)" />
            <p v-else class="muted">No comparable measurements in this range. The logged sets appear below.</p>
            <p v-if="currentMetric === 'estimate'" class="muted training-chart-note">Epley estimate from logged barbell sets of 1–10 reps. RIR is excluded.</p>
            <p v-if="currentMetric === 'volume'" class="muted training-chart-note">Logged load × reps, summed per session{{ focused.mode === 'dumbbell' ? ' per dumbbell' : '' }}{{ focused.perSide ? ' per side' : '' }}. Sessions with missing load or reps are excluded.</p>
            <p v-if="focused.mode === 'equipment'" class="muted training-chart-note">Compare only on the same machine and setup.</p>
            <p v-if="focused.mode === 'bodyweight'" class="muted training-chart-note">Bodyweight progression uses reps.</p>
            <div v-if="last && first && currentMetric" class="training-record">
              <span v-if="best">{{ dateRange ? 'Best in range' : 'Personal record' }} <strong>{{ number(best.value) }} {{ metricUnit(currentMetric) }}</strong> · {{ dateLabel(best.date) }}</span>
              <span v-if="points.length > 1 && (comparable || volumeMetric)">First to latest <strong>{{ last.value - first.value > 0 ? '+' : '' }}{{ number(last.value - first.value) }} {{ metricUnit(currentMetric) }}</strong></span>
              <label v-if="splitComparison.length > 1" class="training-compare"><input v-model="compareDays" type="checkbox"> Compare recorded training days</label>
            </div>
            <dl v-if="compareDays && splitComparison.length > 1 && currentMetric" class="training-day-comparison">
              <div v-for="day in splitComparison" :key="day.name"><dt>{{ day.name }}</dt><dd><strong>{{ number(day.best.value) }} {{ metricUnit(currentMetric) }}</strong> · {{ day.count }} {{ day.count === 1 ? 'session' : 'sessions' }}</dd></div>
            </dl>
          </template>
          <p v-else class="muted">Exercise analysis will appear when logged sets are available.</p>
        </section>

        <section v-if="active === 'Overview' || active === 'Program'" class="training-program" :class="{ 'dashboard-panel dashboard-inset': active === 'Overview' }">
          <div class="training-section-title"><h2>{{ active === 'Overview' ? 'Current split' : 'Current program' }}</h2>
            <a v-if="active === 'Overview'" :href="href('Program')" @click="follow">Full program</a>
            <span v-else-if="updatedPlan" class="muted">Updated {{ dateLabel(updatedPlan) }}</span>
          </div>
          <div v-if="data.program.days.length" :class="active === 'Overview' ? 'training-split' : 'training-program-grid'">
            <template v-for="day in data.program.days" :key="day.name">
              <a v-if="active === 'Overview'" class="dashboard-stat" :href="programHref(day.name)" @click="follow">
                <small>{{ day.weekday }}</small><strong>{{ day.name }}</strong><span>{{ number(day.sets) }} sets</span>
              </a>
              <article v-else :id="day.name" class="dashboard-panel dashboard-inset">
                <h3>{{ day.name }}</h3><p class="muted">{{ day.weekday }} · {{ number(day.sets) }} sets</p>
                <ol class="training-plan-slots">
                  <li v-for="slot in day.slots" :key="slot.id">
                    <strong>{{ slot.name }}</strong>
                    <span>{{ targetLabel(slot) }}</span>
                    <small v-if="slot.muscle || programNote(slot)">{{ [slot.muscle, programNote(slot)].filter(Boolean).join(' · ') }}</small>
                  </li>
                </ol>
              </article>
            </template>
          </div>
          <p v-else class="muted">No active program slots are available.</p>
        </section>

        <section v-if="active === 'Overview'" class="training-recent dashboard-panel dashboard-inset">
          <div class="training-section-title"><h2>Recent sessions</h2><a :href="href('Sessions')" @click="follow">All sessions</a></div>
          <ul v-if="sessions.length" class="training-recent-list">
            <li v-for="session in sessions.slice(0, 4)" :key="session.id"><a :href="sessionHref(session.id)" @click="follow"><strong>{{ sessionLabel(session) }}</strong><small>{{ sessionTime(session) }} · {{ session.count }} sets · Duration {{ durationLabel(session.durationSeconds) }}<span v-if="session.inferred"> · Split inferred</span></small><AppIcon name="right" :size="18" /></a></li>
          </ul>
          <p v-else class="muted">No workout sessions are available.</p>
        </section>

        <section v-if="active === 'Sessions'">
          <div class="training-section-title"><h2>Workout history</h2><label>Filter sessions<input v-model="search" type="search" placeholder="Date, split, or exercise" @input="limit = 15"></label></div>
          <p class="muted">A dash marks an unrecorded value. Targets, when shown, are a reference to the current plan.</p>
          <p v-if="visibleSessions.outsideFilter" class="muted">The opened session is shown alongside your filtered results.</p>
          <p v-if="!visibleSessions.items.length" class="muted">{{ search ? 'No sessions match this filter.' : 'No workout sessions are available.' }}</p>
          <article v-for="session in visibleSessions.items" :key="session.id" class="training-session dashboard-panel">
            <button type="button" class="training-expand" :aria-expanded="openSession === session.id" @click="toggleSession(session.id)">
              <span><strong>{{ sessionLabel(session) }}</strong><small>{{ sessionTime(session) }} · {{ session.count }} sets · Duration {{ durationLabel(session.durationSeconds) }}<span v-if="session.inferred"> · Split inferred</span></small></span><span aria-hidden="true"><AppIcon :name="openSession === session.id ? 'minus' : 'add'" :size="18" /></span>
            </button>
            <div v-if="openSession === session.id" class="training-session-body">
              <p v-if="session.program || (session.title && session.title !== session.split)" class="muted">{{ [session.program, session.title].filter(Boolean).join(' · ') }}</p>
              <p v-if="session.orderSource === 'program'" class="training-order-note muted">Exercise order follows the current program where matched.</p>
              <p v-else-if="session.orderSource === 'alphabetical'" class="training-order-note muted">Exercise order unavailable · listed alphabetically.</p>
              <div class="training-session-exercises">
                <div v-for="exercise in session.exercises" :key="exercise.series" class="training-session-exercise">
                  <h3><a :href="exerciseHref(exercise.series)" @click="follow">{{ exercise.name }}</a></h3>
                  <p v-if="exercise.target" class="training-target">Current target · {{ targetLabel(exercise.target) }}</p>
                  <SetTable :exercise="exercise" />
                </div>
              </div>
            </div>
          </article>
          <button v-if="visibleSessions.more" type="button" @click="limit += 15">Show older sessions</button>
        </section>

        <section v-if="active === 'Exercises' && filteredHistory">
          <div class="training-section-title"><h2>Logged sets</h2><span class="muted">{{ filteredHistory.entries.length }} sessions</span></div>
          <p v-if="!filteredHistory.entries.length" class="muted">No logged sets in this range.</p>
          <article v-for="{ session, sets } in filteredHistory.entries.slice(0, limit)" :key="session.id" class="training-session dashboard-panel dashboard-inset">
            <h3><a :href="sessionHref(session.id)" @click="follow">{{ dateLabel(session.day) }} · {{ sessionLabel(session) }}</a></h3>
            <SetTable :exercise="{ sets, mode: filteredHistory.mode, perSide: filteredHistory.perSide }" />
          </article>
          <button v-if="filteredHistory.entries.length > limit" type="button" @click="limit += 15">Show older sets</button>
        </section>
        <p v-if="data.omitted || data.program.omitted" class="muted">{{ data.omitted }} duplicate or incomplete log rows and {{ data.program.omitted }} incomplete active plan slots were excluded.</p>
      </template>
    </div>
    <NotionAnalysisPrompt v-if="!settings && active !== 'Activity' && data?.connected && data.logSource && !data.logError"
      mode="training" />
  </main>
</template>
