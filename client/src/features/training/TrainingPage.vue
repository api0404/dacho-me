<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { computed, defineAsyncComponent, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import NotionAnalysisPrompt from "../../shared/NotionAnalysisPrompt.vue";
import TrainingChart from "./TrainingChart.vue";
import SetTable from "./SetTable.vue";
import {
  bestPoint, dateLabel, eligible, exerciseHistory, latestSetImprovements, loadType, metricLabel, metricUnit, number,
  periodStart, programNote, progression, referenceValues, sessionDay, sessionLabel, sessionTime, setLabel,
  targetLabel, type Analytics, type Exercise, type History, type Metric, type SetEntry, type TrainingSettings,
} from "./model";
import "./training.css";

const SyncStatus = defineAsyncComponent(() => import("../boostcamp/BoostcampPage.vue"));
const SyncControls = defineAsyncComponent(() => import("../boostcamp/BoostcampSettings.vue"));
const query = new URLSearchParams(location.search);
const settings = location.pathname.replace(/\/$/, "") === "/training/settings";
const tabs = ["Overview", "Program", "Sessions", "Exercises", "Settings"] as const;
const active = settings ? "Settings" : tabs.slice(0, 4).find(tab => tab.toLowerCase() === query.get("view")) ?? "Overview";
const href = (tab: string) => tab === "Overview" ? "/training" : tab === "Settings" ? "/training/settings" : "/training?view=" + tab.toLowerCase();
const sessionHref = (id: string) => href("Sessions") + "&session=" + encodeURIComponent(id);
const exerciseHref = (id: string) => href("Exercises") + "&exercise=" + encodeURIComponent(id);
const data = ref<Analytics>();
const config = ref<TrainingSettings>();
const planSource = ref("");
const logSource = ref("");
const syncRevision = ref(0);
const settingsMessage = ref("");
const error = ref("");
const busy = ref(false);
const seriesId = ref(query.get("exercise") ?? "");
const metric = ref<Metric>("load");
const dateRange = ref(0);
const referenceChoice = ref<number>();
const compareDays = ref(false);
const openSession = ref(query.get("session") ?? "");
const search = ref("");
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
  const available = active === "Exercises" ? series.value : usableSeries.value;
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
    items: !q && selected.value && !page.includes(selected.value) ? [...page, selected.value] : page,
  };
});
function choose(event: Event) {
  seriesId.value = (event.target as HTMLSelectElement).value;
  referenceChoice.value = undefined;
  compareDays.value = false;
  limit.value = 15;
}
async function load() {
  error.value = "";
  try {
    if (settings) {
      config.value = await apiJson<TrainingSettings>("/training/settings");
      planSource.value = config.value.planSource ?? "";
      logSource.value = config.value.logSource ?? "";
    } else {
      data.value = await apiJson<Analytics>("/training/analytics");
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not load Training.";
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
onMounted(() => {
  document.title = "Training";
  void load();
});
</script>

<template>
  <main class="training-page account-page dashboard-page page-grid site-frame">
    <PageHeader title="Training" />
    <PageTabs class="training-tabs" label="Training">
      <a v-for="tab in tabs" :key="tab" :href="href(tab)" :aria-current="active === tab ? 'page' : undefined">{{ tab }}</a>
    </PageTabs>
    <div class="page-body dashboard-stack">
      <JsonExportButton v-if="(data?.connected && (data.logSource || data.planSource)) || (config?.connected && (config.logSource || config.planSource))" scope="training" />
      <template v-if="settings">
        <SyncStatus :key="syncRevision" />
        <section id="training-notion" class="dashboard-panel dashboard-inset">
          <div class="training-section-title"><h2>Notion data sources</h2><a href="/account#notion-connection">Manage Notion connection</a></div>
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
        <SyncControls />
      </template>
      <InlineNotice v-else-if="error" tone="error">{{ error }} <button type="button" @click="load">Retry</button></InlineNotice>
      <InlineNotice v-else-if="!data">Loading training data…</InlineNotice>
      <template v-else>
        <section v-if="!data.connected || !data.logSource || !data.planSource || data.logError || data.planError" class="dashboard-stat training-source-note">
          <p v-if="!data.connected || !data.logSource"><a href="/account#notion-connection">Set up a Notion training log</a> to see training history.</p>
          <p v-if="!data.planSource"><a href="/training/settings">Set up the Notion training plan</a> to see the split and targets.</p>
          <InlineNotice v-if="data.logError" tone="error">{{ data.logError }}</InlineNotice>
          <InlineNotice v-if="data.planError" tone="error">{{ data.planError }}</InlineNotice>
        </section>

        <dl v-if="active === 'Overview'" class="training-summary">
          <div><dt>Past 7 days</dt><dd>{{ data.logError || !data.connected || !data.logSource ? '—' : recentWeek.length }}<small>sessions logged</small></dd></div>
          <div><dt>Past 7 days</dt><dd>{{ data.logError || !data.connected || !data.logSource ? '—' : recentSets }}<small>working sets logged</small></dd></div>
          <div><dt>Weekly plan</dt><dd>{{ number(data.program.sets) }}<small>planned sets<span v-if="data.program.days.length"> · {{ data.program.days.length }} days</span></small></dd></div>
        </dl>

        <section v-if="active === 'Overview' && sessions.length" class="dashboard-panel dashboard-inset training-preview" aria-labelledby="top-sets-heading">
          <div class="training-section-title">
            <h2 id="top-sets-heading">Recent top sets</h2>
            <div v-if="selectedImprovement" class="training-preview-meta">
              <span v-if="comparison.improvements.length > 1" class="training-preview-position">{{ improvementIndex + 1 }} / {{ comparison.improvements.length }}</span>
              <a :href="exerciseHref(selectedImprovement.exercise.series)">Analyze exercise</a>
            </div>
          </div>
          <div v-if="selectedImprovement" class="training-set-layout" :class="{ 'has-arrows': comparison.improvements.length > 1 }">
            <button v-if="comparison.improvements.length > 1" class="training-set-arrow" type="button"
              aria-label="Previous improved set" @click="moveImprovement(-1)">←</button>
            <div class="training-set-comparison" aria-live="polite" aria-atomic="true">
              <p class="training-preview-label"><strong>{{ selectedImprovement.exercise.name }} · Set {{ selectedImprovement.order }}</strong></p>
              <p class="training-preview-label">
                <strong>{{ comparedSetLabel(selectedImprovement.current, selectedImprovement.exercise) }}</strong>
                · {{ improvementPercent.format(selectedImprovement.change) }} {{ selectedImprovement.metric }}
              </p>
              <p class="training-preview-label muted">
                Previously {{ comparedSetLabel(selectedImprovement.previous, selectedImprovement.exercise) }}
                on <a :href="sessionHref(selectedImprovement.previousSession.id)">{{ dateLabel(sessionDay(selectedImprovement.previousSession)) }}</a>
              </p>
            </div>
            <button v-if="comparison.improvements.length > 1" class="training-set-arrow" type="button"
              aria-label="Next improved set" @click="moveImprovement(1)">→</button>
          </div>
          <p v-else class="training-preview-label training-preview-empty muted">
            {{ comparison.compared ? 'No set improved in the latest workout.' : 'No comparable sets from a previous workout yet.' }}
          </p>
        </section>

        <section v-if="active === 'Exercises'" class="dashboard-panel dashboard-inset training-progression">
          <h2>Exercise analysis</h2>
          <div v-if="focused" class="training-filters">
            <label>Exercise
              <select :value="focused.id" @change="choose">
                <option v-for="item in series" :key="item.id" :value="item.id">{{ seriesOption(item) }}</option>
              </select>
            </label>
            <label>Date range
              <select v-model.number="dateRange" @change="limit = 15; referenceChoice = undefined">
                <option :value="0">All dates</option><option :value="30">Past 30 days</option>
                <option :value="90">Past 90 days</option><option :value="365">Past year</option>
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

        <section v-if="active === 'Overview' || active === 'Program'" class="training-program">
          <div class="training-section-title"><h2>{{ active === 'Overview' ? 'Current split' : 'Current program' }}</h2>
            <a v-if="active === 'Overview'" :href="href('Program')">Full program</a>
            <span v-else-if="updatedPlan" class="muted">Updated {{ dateLabel(updatedPlan) }}</span>
          </div>
          <div v-if="data.program.days.length" :class="active === 'Overview' ? 'training-split' : 'training-program-grid'">
            <template v-for="day in data.program.days" :key="day.name">
              <a v-if="active === 'Overview'" class="dashboard-stat" :href="href('Program') + '#' + encodeURIComponent(day.name)">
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

        <section v-if="active === 'Overview'" class="training-recent">
          <div class="training-section-title"><h2>Recent sessions</h2><a :href="href('Sessions')">All sessions</a></div>
          <ul v-if="sessions.length" class="training-recent-list">
            <li v-for="session in sessions.slice(0, 4)" :key="session.id"><a :href="sessionHref(session.id)"><strong>{{ sessionLabel(session) }}</strong><small>{{ sessionTime(session) }} · {{ session.count }} sets<span v-if="session.inferred"> · Split inferred</span></small><span aria-hidden="true">›</span></a></li>
          </ul>
          <p v-else class="muted">No workout sessions are available.</p>
        </section>

        <section v-if="active === 'Sessions'">
          <div class="training-section-title"><h2>Workout history</h2><label>Filter sessions<input v-model="search" type="search" placeholder="Date, split, or exercise" @input="limit = 15"></label></div>
          <p class="muted">A dash marks an unrecorded value. Targets, when shown, are a reference to the current plan.</p>
          <p v-if="!visibleSessions.items.length" class="muted">{{ search ? 'No sessions match this filter.' : 'No workout sessions are available.' }}</p>
          <article v-for="session in visibleSessions.items" :key="session.id" class="training-session dashboard-panel">
            <button type="button" class="training-expand" :aria-expanded="openSession === session.id" @click="openSession = openSession === session.id ? '' : session.id">
              <span><strong>{{ sessionLabel(session) }}</strong><small>{{ sessionTime(session) }} · {{ session.count }} sets<span v-if="session.inferred"> · Split inferred</span></small></span><span aria-hidden="true">{{ openSession === session.id ? '−' : '+' }}</span>
            </button>
            <div v-if="openSession === session.id" class="training-session-body">
              <p v-if="session.program || (session.title && session.title !== session.split)" class="muted">{{ [session.program, session.title].filter(Boolean).join(' · ') }}</p>
              <p v-if="session.orderSource === 'program'" class="training-order-note muted">Exercise order follows the current program where matched.</p>
              <p v-else-if="session.orderSource === 'alphabetical'" class="training-order-note muted">Exercise order unavailable · listed alphabetically.</p>
              <div class="training-session-exercises">
                <div v-for="exercise in session.exercises" :key="exercise.series" class="training-session-exercise">
                  <h3><a :href="exerciseHref(exercise.series)">{{ exercise.name }}</a></h3>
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
            <h3><a :href="sessionHref(session.id)">{{ dateLabel(session.day) }} · {{ sessionLabel(session) }}</a></h3>
            <SetTable :exercise="{ sets, mode: filteredHistory.mode, perSide: filteredHistory.perSide }" />
          </article>
          <button v-if="filteredHistory.entries.length > limit" type="button" @click="limit += 15">Show older sets</button>
        </section>
        <p v-if="data.omitted || data.program.omitted" class="muted">{{ data.omitted }} duplicate or incomplete log rows and {{ data.program.omitted }} incomplete active plan slots were excluded.</p>
      </template>
    </div>
    <NotionAnalysisPrompt v-if="data?.connected && data.logSource && !data.logError"
      mode="training" />
  </main>
</template>
