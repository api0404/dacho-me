<script setup lang="ts">
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import PageToolbar from "../../shared/PageToolbar.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { navigate } from "../../shared/navigation";
import { useViewState } from "../../shared/mobile/runtime";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  ref,
  watch,
} from "vue";
import { apiJson } from "../../shared/api";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import { useLocationUrl } from "../../shared/useLocationUrl";
import CombinedActivityOverview from "../activity/CombinedActivityOverview.vue";
import ActivityOverview from "../activity/ActivityOverview.vue";
import TrainingChart from "./TrainingChart.vue";
import SetTable from "./SetTable.vue";
import FitnessMedia from "../fitness-media/FitnessMedia.vue";
import { exerciseRef, sessionRef, type Context } from "../fitness-media/model";
import JournalContext from "../journal/JournalContext.vue";
import { appUser, appGrants } from "../../shared/mobile/access";
import {
  bestPoint,
  dateLabel,
  durationLabel,
  eligible,
  exerciseHistory,
  latestSetImprovements,
  loadType,
  metricLabel,
  metricUnit,
  number,
  periodStart,
  programNote,
  progression,
  referenceValues,
  sessionDay,
  sessionLabel,
  sessionTime,
  setLabel,
  targetLabel,
  type Analytics,
  type Exercise,
  type History,
  type Metric,
  type Session,
  type SetEntry,
} from "./model";
import "./training.css";

const { url, follow } = useLocationUrl();
const props = defineProps<{ settingsOnly?: boolean }>();
const GymOccupancyPage = defineAsyncComponent(
  () => import("./GymOccupancyPage.vue"),
);
const tabs = [
  "Overview",
  "Movement",
  "Exercises",
  "Workouts",
  "Gym occupancy",
  "Media",
] as const;
const slug = (tab: (typeof tabs)[number]) =>
  tab === "Gym occupancy" ? "occupancy" : tab.toLowerCase();
type Tab = (typeof tabs)[number] | "Settings";
const settingsAnchors = new Set([
  "#settings",
  "#sync-heading",
  "#training-notion",
  "#boostcamp",
  "#training-sync",
  "#activity-settings",
]);
const workoutView = computed(() => {
  const current = url.value;
  const legacyView = current.searchParams.get("view") ?? current.hash.slice(1);
  if (legacyView === "sessions") return "Sessions";
  if (legacyView === "program") return "Program";
  return current.searchParams.has("session") ? "Sessions" : "Program";
});
const active = computed(() => {
  if (props.settingsOnly) return "Settings";
  const current = url.value;
  if (
    current.hash === "#activity" ||
    current.searchParams.get("view") === "activity"
  )
    return "Movement";
  const tabFor = (value: string | null) =>
    value === "program" || value === "sessions"
      ? "Workouts"
      : tabs.find((tab) => slug(tab) === value);
  return (
    tabFor(current.searchParams.get("view")) ??
    tabFor(current.hash.slice(1)) ??
    (current.pathname.replace(/\/$/, "") === "/training/settings"
      ? "Settings"
      : undefined) ??
    (settingsAnchors.has(current.hash) ? "Settings" : undefined) ??
    (current.searchParams.has("session") || current.searchParams.has("day")
      ? "Workouts"
      : current.searchParams.has("exercise")
        ? "Exercises"
        : "Overview")
  );
});
const settings = computed(() => active.value === "Settings");
const href = (tab: Tab, query = "") => {
  if (tab === "Settings") return "/more?settings=activity";
  const exercise =
    tab === "Exercises" && seriesId.value
      ? "?exercise=" + encodeURIComponent(seriesId.value)
      : "";
  return "/training" + (query || exercise) + "#" + slug(tab);
};
const sessionHref = (id: string) =>
  "/training?session=" + encodeURIComponent(id) + "#sessions";
const exerciseHref = (id: string) =>
  href("Exercises", "?exercise=" + encodeURIComponent(id));
const programHref = (day: string) =>
  "/training?day=" + encodeURIComponent(day) + "#program";
const data = ref<Analytics>();
const programDay = computed(() => {
  if (active.value !== "Workouts" || workoutView.value !== "Program") return;
  return (
    url.value.searchParams.get("day") ??
    data.value?.program.days.find(
      (day) => url.value.hash === "#" + encodeURIComponent(day.name),
    )?.name
  );
});
const activityAvailable = ref(false);
const error = ref("");
const seriesId = ref("");
const measureOptions: Record<Metric, string> = {
  load: "Top load",
  estimate: "Est. 1RM",
  reps: "Top reps",
  sets: "Sets / session",
  volume: "Load × reps",
};
const metric = useViewPreference<Metric>(
  "exercises:metric",
  "load",
  Object.keys(measureOptions) as Metric[],
);
const chartRanges = [
  { value: 0, label: "All time" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "1 year" },
];
const dateRange = useViewPreference(
  "exercises:chart-range",
  0,
  chartRanges.map((range) => range.value),
);
const referenceChoice = ref<number>();
const compareDays = ref(false);
const openSession = ref("");
const search = useViewState("search", "");
const limit = ref(15);

const sessions = computed(() => data.value?.sessions ?? []);
const series = computed(() => exerciseHistory(sessions.value));
const canUseMedia = computed(() => appGrants.value?.files === true);
const mediaContext = computed<Context>(() => ({
  exerciseId: url.value.searchParams.get("mediaExercise") ?? "",
  sessionId: url.value.searchParams.get("mediaSession") ?? "",
  setPageId: url.value.searchParams.get("mediaSet") ?? "",
}));
function mediaHref(session?: Session, exercise?: Exercise, set?: SetEntry) {
  const params = new URLSearchParams();
  if (session) params.set("mediaSession", sessionRef(session));
  if (exercise && exerciseRef(exercise))
    params.set("mediaExercise", exerciseRef(exercise));
  if (set?.pageId) params.set("mediaSet", set.pageId);
  return href("Media", params.size ? "?" + params : "");
}
const historyMediaExercise = computed(() => {
  const history =
    series.value.find((item) => item.id === seriesId.value) ?? series.value[0];
  return history?.entries[0]?.session.exercises.find(
    (exercise) => exercise.series === history.id,
  );
});
type SetAttachment = {
  pageId: string;
  setId: string;
  identity: string;
  count: number;
};
const attachments = ref<Map<string, number>>(new Map());
const attachmentKey = (id: string, pageId?: string, identity?: string) =>
  JSON.stringify([pageId, id, identity]);
function setCount(set: SetEntry) {
  return (
    attachments.value.get(
      attachmentKey(set.id, set.pageId, set.mediaIdentity),
    ) ?? 0
  );
}
const countsActive = () =>
  location.pathname.replace(/\/$/, "") === "/training" &&
  (active.value === "Exercises" ||
    (active.value === "Workouts" && workoutView.value === "Sessions"));
async function loadMediaCounts() {
  if (!canUseMedia.value || !countsActive()) return;
  const revision = mediaRefresh.freshness.capture();
  try {
    const { sets } = await apiJson<{ sets: SetAttachment[] }>(
      "/fitness-media/training/counts",
      { cache: "no-store" },
    );
    if (!canUseMedia.value) return;
    attachments.value = new Map(
      sets.map((set) => [
        attachmentKey(set.setId, set.pageId, set.identity),
        set.count,
      ]),
    );
    mediaRefresh.freshness.markFresh(revision);
  } catch {
    attachments.value = new Map();
  }
}
const mediaRefresh = useRecordRefresh({
  domains: ["fitness-media"],
  isActive: countsActive,
  load: loadMediaCounts,
});
watch([canUseMedia, active, workoutView], () => {
  if (!canUseMedia.value) attachments.value = new Map();
  else if (countsActive()) void mediaRefresh.refresh();
});

const seriesLabels = computed(() => {
  const names = new Map<string, History[]>();
  for (const item of series.value) {
    const key = JSON.stringify([item.name, item.mode, item.perSide]);
    const group = names.get(key) ?? [];
    group.push(item);
    names.set(key, group);
  }
  const labels = new Map<string, string>();
  for (const group of names.values())
    group.forEach((item, i) => {
      const variant = group.length > 1 ? ` ${i + 1}` : "";
      const count = item.entries.length;
      labels.set(
        item.id,
        `${item.name} · ${loadType(item.mode)}${variant}${item.perSide ? " / side" : ""} · ${count} ${count === 1 ? "session" : "sessions"}`,
      );
    });
  return labels;
});
const seriesOption = (item: History) => seriesLabels.value.get(item.id);
const usableSeries = computed(() =>
  series.value.filter((item) => eligible(item).length),
);
const focused = computed(() => {
  const available =
    active.value === "Exercises" ? series.value : usableSeries.value;
  return (
    available.find((item) => item.id === seriesId.value) ??
    [...available].sort(
      (a, b) =>
        Number(b.mode === "barbell") - Number(a.mode === "barbell") ||
        b.entries.length - a.entries.length,
    )[0]
  );
});
const updatedPlan = computed(() =>
  data.value?.program.versions
    .filter(
      (version) =>
        /^\d{4}-\d{2}-\d{2}$/.test(version) &&
        Number.isFinite(Date.parse(version)),
    )
    .sort()
    .at(-1),
);
const comparison = computed(() =>
  latestSetImprovements(sessions.value, series.value),
);
const improvementIndex = ref(0);
const selectedImprovement = computed(
  () => comparison.value.improvements[improvementIndex.value],
);
function moveImprovement(direction: number) {
  const count = comparison.value.improvements.length;
  improvementIndex.value = (improvementIndex.value + direction + count) % count;
}
const improvementPercent = new Intl.NumberFormat(undefined, {
  style: "percent",
  signDisplay: "always",
  maximumFractionDigits: 2,
});
const comparedSetLabel = (set: SetEntry, exercise: Exercise) => {
  const reps = `${number(set.reps)} reps${exercise.perSide ? " / side" : ""}`;
  const load = setLabel(set, exercise.mode);
  return exercise.mode === "bodyweight"
    ? `${reps} at bodyweight`
    : `${load} × ${reps}`;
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
const metrics = computed(() =>
  filteredHistory.value ? eligible(filteredHistory.value) : [],
);
const currentMetric = computed(() =>
  metrics.value.includes(metric.value) ? metric.value : metrics.value[0],
);
const referenceField = computed(() => {
  if (currentMetric.value === "load") return "reps";
  if (currentMetric.value === "reps" && focused.value?.mode !== "bodyweight")
    return "load";
});
const references = computed(() =>
  filteredHistory.value && referenceField.value
    ? referenceValues(filteredHistory.value, referenceField.value)
    : [],
);
const reference = computed(() => {
  if (referenceChoice.value === 0 && currentMetric.value === "load")
    return undefined;
  return referenceChoice.value !== undefined &&
    references.value.includes(referenceChoice.value)
    ? referenceChoice.value
    : references.value[0];
});
const points = computed(() =>
  filteredHistory.value && currentMetric.value
    ? progression(filteredHistory.value, currentMetric.value, reference.value)
    : [],
);
const lowerIsBetter = computed(
  () => currentMetric.value === "load" && focused.value?.mode === "assisted",
);
const volumeMetric = computed(
  () => currentMetric.value === "sets" || currentMetric.value === "volume",
);
const comparable = computed(
  () =>
    !volumeMetric.value &&
    (!referenceField.value || reference.value !== undefined),
);
const best = computed(() =>
  comparable.value ? bestPoint(points.value, lowerIsBetter.value) : undefined,
);
const first = computed(() => points.value[0]);
const last = computed(() => points.value.at(-1));
const splitComparison = computed(() => {
  if (!filteredHistory.value || !currentMetric.value || !comparable.value)
    return [];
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
  return [...days]
    .flatMap(([name, entries]) => {
      const measured = progression(
        { ...history, entries },
        currentMetric.value!,
        reference.value,
      );
      const best = bestPoint(measured, lowerIsBetter.value);
      return best ? [{ name, best, count: measured.length }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
});
function setMetric(event: Event) {
  metric.value = (event.target as HTMLSelectElement).value as Metric;
  referenceChoice.value = undefined;
}
const selected = computed(() =>
  sessions.value.find((item) => item.id === openSession.value),
);
const visibleSessions = computed(() => {
  const q = search.value.trim().toLocaleLowerCase();
  const filtered = q
    ? sessions.value.filter((session) =>
        [
          sessionLabel(session),
          session.day,
          session.title,
          session.program,
          ...session.exercises.map((exercise) => exercise.name),
        ].some((value) => value?.toLocaleLowerCase().includes(q)),
      )
    : sessions.value;
  const page = filtered.slice(0, limit.value);
  return {
    more: filtered.length > limit.value,
    outsideFilter:
      !!q && !!selected.value && !filtered.includes(selected.value),
    items:
      selected.value && !page.includes(selected.value)
        ? [...page, selected.value]
        : page,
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
const refresh = useRecordRefresh({
  domains: ["training"],
  isActive: () => location.pathname.startsWith("/training"),
  canRefresh: () => !settings.value,
  load: () => load(true),
});
async function load(force = false) {
  if (settings.value || active.value === "Gym occupancy") return;
  if (!force && data.value && !refresh.freshness.stale(90_000)) return;
  const version = ++readVersion,
    freshnessVersion = refresh.freshness.capture();
  error.value = "";
  try {
    const result = await apiJson<Analytics>("/training/analytics");
    if (version !== readVersion) return;
    data.value = result;
    refresh.freshness.markFresh(freshnessVersion);
  } catch (cause) {
    if (version === readVersion)
      error.value =
        cause instanceof Error ? cause.message : "Could not load Training.";
  }
}
watch(
  [
    active,
    workoutView,
    () => url.value.searchParams.get("exercise"),
    () => url.value.searchParams.get("session"),
    () => url.value.searchParams.get("day"),
  ],
  ([, , exercise, session]) => {
    if (exercise) seriesId.value = exercise;
    if (active.value === "Workouts" && workoutView.value === "Sessions")
      openSession.value = session ?? "";
    limit.value = 15;
    referenceChoice.value = undefined;
    compareDays.value = false;
    improvementIndex.value = 0;
    void load();
  },
  { immediate: true },
);
watch(
  [data, programDay],
  ([, day]) => {
    if (day) document.getElementById(day)?.scrollIntoView();
  },
  { flush: "post" },
);
async function showActivitySettings() {
  if (url.value.hash !== "#activity-settings") return;
  await nextTick();
  document.getElementById("activity-settings")?.scrollIntoView();
}
watch(() => url.value.hash, showActivitySettings);
onMounted(() => {
  document.title = "Activity";
  void showActivitySettings();
});
</script>

<template>
  <component
    :is="settingsOnly ? 'div' : 'main'"
    :class="{ 'settings-embedded': settingsOnly }"
    class="training-page account-page dashboard-page page-grid site-frame"
  >
    <PageHeader
      v-if="!settingsOnly"
      :title="settingsOnly ? 'Activity settings' : 'Activity'"
    >
      <template #actions>
        <JsonExportButton
          v-if="!settingsOnly && active === 'Movement' && activityAvailable"
          key="activity"
          scope="activity"
        />
        <JsonExportButton
          v-else-if="
            !settingsOnly &&
            active !== 'Movement' &&
            active !== 'Gym occupancy' &&
            data &&
            !settings
          "
          key="training"
          scope="training"
        />
        <a
          v-if="!settingsOnly"
          class="module-link"
          href="/more?settings=activity"
          >Settings</a
        ></template
      >
    </PageHeader>
    <PageTabs v-if="!settingsOnly" class="training-tabs" label="Activity">
      <a
        v-for="tab in tabs"
        :key="tab"
        :href="href(tab)"
        :aria-current="active === tab ? 'location' : undefined"
        @click="follow"
        >{{ tab }}</a
      >
    </PageTabs>
    <div class="page-body dashboard-stack">
      <nav
        v-if="active === 'Workouts'"
        class="workout-views"
        aria-label="Workouts"
      >
        <a
          v-for="view in ['Program', 'Sessions'] as const"
          :key="view"
          :href="'/training#' + view.toLowerCase()"
          :aria-current="workoutView === view ? 'location' : undefined"
          @click="follow"
          >{{ view }}</a
        >
      </nav>
      <PageToolbar
        v-if="active === 'Exercises' && focused"
        class="exercise-toolbar"
      >
        <label
          >Exercise
          <select aria-label="Exercise" :value="focused.id" @change="choose">
            <option v-for="item in series" :key="item.id" :value="item.id">
              {{ seriesOption(item) }}
            </option>
          </select>
        </label>
        <label v-if="currentMetric" class="exercise-measure"
          >Measure
          <select :value="currentMetric" @change="setMetric">
            <option v-for="option in metrics" :key="option" :value="option">
              {{
                option === "load" && focused.mode === "assisted"
                  ? "Least assistance"
                  : measureOptions[option]
              }}
            </option>
          </select>
        </label>
        <label v-if="references.length" class="exercise-reference"
          >{{ referenceField === "reps" ? "Reps per set" : "Logged load" }}
          <select
            :value="reference ?? 0"
            @change="
              referenceChoice = Number(
                ($event.target as HTMLSelectElement).value,
              )
            "
          >
            <option v-if="currentMetric === 'load'" :value="0">Any reps</option>
            <option v-for="value in references" :key="value" :value="value">
              {{ number(value) }}{{ referenceField === "load" ? " kg" : "" }}
            </option>
          </select>
        </label>
        <PeriodSelector
          v-model="dateRange"
          label="Date range"
          :options="chartRanges"
          @update:model-value="
            limit = 15;
            referenceChoice = undefined;
          "
          toolbar
        />
      </PageToolbar>
      <template v-if="settings">
        <section id="activity-settings" class="dashboard-panel dashboard-inset">
          <a href="/more?settings=activity">Manage Activity settings</a>
        </section>
      </template>
      <GymOccupancyPage v-else-if="active === 'Gym occupancy'" />
      <FitnessMedia
        v-else-if="active === 'Media'"
        area="training"
        :sessions="sessions"
        :context="mediaContext"
        @clear-context="navigate(href('Media'), { replace: true })"
      />
      <ActivityOverview
        v-else-if="active === 'Movement'"
        :sessions="sessions"
        :training-available="!!data"
        @available="activityAvailable = $event"
      />
      <CombinedActivityOverview
        v-else-if="active === 'Overview'"
        :data="data"
        :error="error"
        @retry="load(true)"
      />
      <InlineNotice v-else-if="error" tone="error"
        >{{ error }}
        <button type="button" @click="load(true)">Retry</button></InlineNotice
      >
      <LoadingSkeleton
        v-else-if="!data"
        :layout="
          active === 'Workouts' && workoutView === 'Sessions'
            ? 'list'
            : active === 'Exercises'
              ? 'chart'
              : 'cards'
        "
        label="Loading training data…"
      />
      <template v-else>
        <section
          v-if="active === 'Exercises' && sessions.length"
          class="dashboard-panel dashboard-inset training-preview"
          aria-labelledby="top-sets-heading"
        >
          <div class="training-section-title">
            <h2 id="top-sets-heading">Recent top sets</h2>
            <div v-if="selectedImprovement" class="training-preview-meta">
              <span
                v-if="comparison.improvements.length > 1"
                class="training-preview-position"
                >{{ improvementIndex + 1 }} /
                {{ comparison.improvements.length }}</span
              >
              <a
                :href="exerciseHref(selectedImprovement.exercise.series)"
                @click="follow"
                >Analyze exercise</a
              >
            </div>
          </div>
          <div
            v-if="selectedImprovement"
            class="training-set-layout"
            :class="{ 'has-arrows': comparison.improvements.length > 1 }"
          >
            <button
              v-if="comparison.improvements.length > 1"
              class="training-set-arrow"
              type="button"
              aria-label="Previous improved set"
              @click="moveImprovement(-1)"
            >
              <AppIcon name="back" :size="18" />
            </button>
            <div
              class="training-set-comparison"
              aria-live="polite"
              aria-atomic="true"
            >
              <p class="training-preview-label">
                <strong
                  >{{ selectedImprovement.exercise.name }} · Set
                  {{ selectedImprovement.order }}</strong
                >
              </p>
              <p class="training-preview-label">
                <strong>{{
                  comparedSetLabel(
                    selectedImprovement.current,
                    selectedImprovement.exercise,
                  )
                }}</strong>
                · {{ improvementPercent.format(selectedImprovement.change) }}
                {{ selectedImprovement.metric }}
              </p>
              <p class="training-preview-label muted">
                Previously
                {{
                  comparedSetLabel(
                    selectedImprovement.previous,
                    selectedImprovement.exercise,
                  )
                }}
                on
                <a
                  :href="sessionHref(selectedImprovement.previousSession.id)"
                  @click="follow"
                  >{{
                    dateLabel(sessionDay(selectedImprovement.previousSession))
                  }}</a
                >
              </p>
            </div>
            <button
              v-if="comparison.improvements.length > 1"
              class="training-set-arrow"
              type="button"
              aria-label="Next improved set"
              @click="moveImprovement(1)"
            >
              <AppIcon name="right" :size="18" />
            </button>
          </div>
          <p v-else class="training-preview-label training-preview-empty muted">
            {{
              comparison.compared
                ? "No set improved in the latest workout."
                : "No comparable sets from a previous workout yet."
            }}
          </p>
        </section>

        <section
          v-if="active === 'Exercises'"
          class="dashboard-panel dashboard-inset training-progression"
        >
          <h2 class="visually-hidden">Exercise progression</h2>
          <template v-if="focused">
            <TrainingChart
              v-if="points.length && currentMetric"
              :key="focused.id + currentMetric"
              :points="points"
              :unit="metricUnit(currentMetric)"
              :label="metricLabel(focused.mode, currentMetric)"
            />
            <p v-else class="muted">
              No comparable measurements in this range.
            </p>
            <details
              v-if="
                currentMetric === 'estimate' ||
                currentMetric === 'volume' ||
                focused.mode === 'equipment'
              "
              class="muted training-chart-note"
            >
              <summary>Calculation details</summary>
              <p
                v-if="currentMetric === 'estimate'"
                class="muted training-chart-note"
              >
                Epley estimate from logged barbell sets of 1–10 reps. RIR is
                excluded.
              </p>
              <p
                v-if="currentMetric === 'volume'"
                class="muted training-chart-note"
              >
                Logged load × reps, summed per session{{
                  focused.mode === "dumbbell" ? " per dumbbell" : ""
                }}{{ focused.perSide ? " per side" : "" }}. Sessions with
                missing load or reps are excluded.
              </p>
              <p
                v-if="focused.mode === 'equipment'"
                class="muted training-chart-note"
              >
                Compare only on the same machine and setup.
              </p>
            </details>
            <div v-if="last && first && currentMetric" class="training-record">
              <span v-if="best"
                >{{ dateRange ? "Best in range" : "Personal record" }}
                <strong
                  >{{ number(best.value) }}
                  {{ metricUnit(currentMetric) }}</strong
                >
                · {{ dateLabel(best.date) }}</span
              >
              <span v-if="points.length > 1 && (comparable || volumeMetric)"
                >First to latest
                <strong
                  >{{ last.value - first.value > 0 ? "+" : ""
                  }}{{ number(last.value - first.value) }}
                  {{ metricUnit(currentMetric) }}</strong
                ></span
              >
              <label v-if="splitComparison.length > 1" class="training-compare"
                ><input v-model="compareDays" type="checkbox" /> Compare
                recorded training days</label
              >
            </div>
            <dl
              v-if="compareDays && splitComparison.length > 1 && currentMetric"
              class="training-day-comparison"
            >
              <div v-for="day in splitComparison" :key="day.name">
                <dt>{{ day.name }}</dt>
                <dd>
                  <strong
                    >{{ number(day.best.value) }}
                    {{ metricUnit(currentMetric) }}</strong
                  >
                  · {{ day.count }}
                  {{ day.count === 1 ? "session" : "sessions" }}
                </dd>
              </div>
            </dl>
          </template>
          <p v-else class="muted">
            Exercise analysis will appear when logged sets are available.
          </p>
        </section>

        <section
          v-if="active === 'Workouts' && workoutView === 'Program'"
          class="training-program"
        >
          <PageToolbar title="Current program">
            <span v-if="updatedPlan" class="muted"
              >Updated {{ dateLabel(updatedPlan) }}</span
            >
          </PageToolbar>
          <p v-if="data.program.source === 'boostcamp'" class="muted">{{ data.program.title }} · {{ data.program.version }} · Boostcamp · Week {{ data.program.currentWeek }} · {{ data.program.versionCount }} saved versions</p>
          <div v-if="data.program.days.length" class="training-program-grid">
            <template v-for="day in data.program.days" :key="day.name">
              <article :id="day.name" class="dashboard-panel dashboard-inset">
                <h3>{{ day.name }}</h3>
                <p class="muted">
                  <template v-if="day.weekday">{{ day.weekday }} · </template>{{ number(day.sets) }} sets
                </p>
                <ol class="training-plan-slots">
                  <li v-for="slot in day.slots" :key="slot.id">
                    <strong>{{ slot.name }}</strong>
                    <span>{{ targetLabel(slot) }}</span>
                    <small v-if="slot.muscle || programNote(slot)">{{
                      [slot.muscle, programNote(slot)]
                        .filter(Boolean)
                        .join(" · ")
                    }}</small>
                  </li>
                </ol>
              </article>
            </template>
          </div>
          <p v-else class="muted">No active program slots are available.</p>
        </section>

        <section v-if="active === 'Workouts' && workoutView === 'Sessions'">
          <PageToolbar title="Workout history"
            ><input
              v-model="search"
              type="search"
              aria-label="Filter sessions"
              placeholder="Filter sessions"
              @input="limit = 15"
          /></PageToolbar>
          <p v-if="visibleSessions.outsideFilter" class="muted">
            The opened session is shown alongside your filtered results.
          </p>
          <p v-if="!visibleSessions.items.length" class="muted">
            {{
              search
                ? "No sessions match this filter."
                : "No workout sessions are available."
            }}
          </p>
          <article
            v-for="session in visibleSessions.items"
            :key="session.id"
            class="training-session dashboard-panel"
          >
            <button
              type="button"
              class="training-expand"
              :aria-expanded="openSession === session.id"
              @click="toggleSession(session.id)"
            >
              <span
                ><strong>{{ sessionLabel(session) }}</strong
                ><small
                  >{{ sessionTime(session) }} · {{ session.count }} sets ·
                  Duration {{ durationLabel(session.durationSeconds)
                  }}<span v-if="session.inferred">
                    · Split inferred</span
                  ></small
                ></span
              ><span aria-hidden="true"
                ><AppIcon
                  :name="openSession === session.id ? 'minus' : 'add'"
                  :size="18"
              /></span>
            </button>
            <div
              v-if="openSession === session.id"
              class="training-session-body"
            >
              <p
                v-if="
                  session.program ||
                  (session.title && session.title !== session.split)
                "
                class="muted"
              >
                {{
                  [session.program, session.title].filter(Boolean).join(" · ")
                }}
              </p>
              <p
                v-if="session.orderSource === 'program'"
                class="training-order-note muted"
              >
                Program order
              </p>
              <p
                v-else-if="session.orderSource === 'alphabetical'"
                class="training-order-note muted"
              >
                Alphabetical order
              </p>
              <JournalContext
                v-if="appUser?.role === 'admin' || appGrants?.journal"
                kind="workout"
                :target="session.id"
                :day="session.day"
              />
              <p v-if="canUseMedia">
                <a :href="mediaHref(session)" @click="follow"
                  >Workout recordings</a
                >
              </p>
              <div class="training-session-exercises">
                <div
                  v-for="exercise in session.exercises"
                  :key="exercise.series"
                  class="training-session-exercise"
                >
                  <h3>
                    <a :href="exerciseHref(exercise.series)" @click="follow">{{
                      exercise.name
                    }}</a>
                  </h3>
                  <p v-if="exercise.target" class="training-target">
                    Current target · {{ targetLabel(exercise.target) }}
                  </p>
                  <SetTable
                    :exercise="exercise"
                    :media-count="canUseMedia ? setCount : undefined"
                    :media-href="
                      canUseMedia
                        ? (set) => mediaHref(session, exercise, set)
                        : undefined
                    "
                    @navigate="follow"
                  />
                </div>
              </div>
            </div>
          </article>
          <button
            v-if="visibleSessions.more"
            type="button"
            @click="limit += 15"
          >
            Show older sessions
          </button>
        </section>

        <section v-if="active === 'Exercises' && filteredHistory">
          <div class="training-section-title">
            <h2>Logged sets</h2>
            <a
              v-if="canUseMedia && historyMediaExercise"
              :href="mediaHref(undefined, historyMediaExercise)"
              @click="follow"
              >Exercise recordings</a
            >
            <span class="muted"
              >{{ filteredHistory.entries.length }} sessions</span
            >
          </div>
          <p v-if="!filteredHistory.entries.length" class="muted">
            No logged sets in this range.
          </p>
          <article
            v-for="{ session, sets } in filteredHistory.entries.slice(0, limit)"
            :key="session.id"
            class="training-session dashboard-panel dashboard-inset"
          >
            <h3>
              <a :href="sessionHref(session.id)" @click="follow"
                >{{ dateLabel(session.day) }} · {{ sessionLabel(session) }}</a
              >
            </h3>
            <SetTable
              :exercise="{
                sets,
                mode: filteredHistory.mode,
                perSide: filteredHistory.perSide,
              }"
              :media-count="canUseMedia ? setCount : undefined"
              :media-href="
                canUseMedia
                  ? (set) =>
                      mediaHref(
                        session,
                        session.exercises.find((exercise) =>
                          exercise.sets.some(
                            (row) => row.pageId === set.pageId,
                          ),
                        ),
                        set,
                      )
                  : undefined
              "
              @navigate="follow"
            />
          </article>
          <button
            v-if="filteredHistory.entries.length > limit"
            type="button"
            @click="limit += 15"
          >
            Show older sets
          </button>
        </section>
        <p v-if="data.omitted || data.program.omitted" class="muted">
          {{ data.omitted }} duplicate or incomplete log rows and
          {{ data.program.omitted }} incomplete active plan slots were excluded.
        </p>
      </template>
    </div>
  </component>
</template>
