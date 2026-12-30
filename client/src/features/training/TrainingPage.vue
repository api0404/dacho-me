<script setup lang="ts">
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import PageToolbar from "../../shared/PageToolbar.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { navigate } from "../../shared/navigation";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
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
import StepsPage from "../activity/StepsPage.vue";
import SleepPage from "../activity/SleepPage.vue";
import TrainingChart from "./TrainingChart.vue";
import SetTable from "./SetTable.vue";
import FitnessMedia from "../fitness-media/FitnessMedia.vue";
import { exerciseRef, sessionRef, type Context } from "../fitness-media/model";
import WorkoutDetail from "./WorkoutDetail.vue";
import { contextualBack } from "../../shared/navigation";
import { appUser, appGrants } from "../../shared/mobile/access";
import {
  bestPoint,
  dateLabel,
  eligible,
  exerciseHistory,
  latestSetImprovements,
  loadType,
  metricLabel,
  metricUnit,
  number,
  periodStart,
  programNote,
  programSlotSeries,
  programTargetLabel,
  progression,
  referenceValues,
  sessionDay,
  sessionLabel,
  setLabel,
  type Analytics,
  type Exercise,
  type History,
  type Metric,
  type Session,
  type SetEntry,
  type Slot,
} from "./model";
import "./training.css";
import "../physical-activity/activity-editor.css";
import { trainingOverview } from "../home/model";
import { today } from "../nutrition/types";

const { url, follow } = useLocationUrl();
const props = defineProps<{ settingsOnly?: boolean }>();
const GymOccupancyPage = defineAsyncComponent(
  () => import("./GymOccupancyPage.vue"),
);
const SportsPage = defineAsyncComponent(
  () => import("../physical-activity/SportsPage.vue"),
);
const tabs = [
  "Movement",
  "Sleep",
  "Sessions",
  "Exercises",
  "Workouts",
  "Gym occupancy",
  "Media",
] as const;
const slug = (tab: (typeof tabs)[number]) =>
  tab === "Gym occupancy"
    ? "occupancy"
    : tab === "Sessions"
      ? "all-sessions"
      : tab.toLowerCase();
const primaryTabs = ["Sessions", "Workouts", "Sleep"] as const;
type Tab = (typeof tabs)[number] | "Settings";
const settingsAnchors = new Set([
  "#settings",
  "#sync-heading",
  "#training-notion",
  "#boostcamp",
  "#training-sync",
  "#activity-settings",
]);
const active = computed(() => {
  if (props.settingsOnly) return "Settings";
  const current = url.value;
  if (
    current.hash === "#activity" ||
    current.searchParams.get("view") === "activity"
  )
    return "Movement";
  const tabFor = (value: string | null) =>
    value === "sports" || value === "overview" || value === "sessions"
      ? current.searchParams.has("session")
        ? "Workouts"
        : "Sessions"
      : value === "program"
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
        : "Sessions")
  );
});
const settings = computed(() => active.value === "Settings");
const href = (tab: Tab, query = "") => {
  if (tab === "Settings") return "/more?settings=preferences";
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
  if (active.value !== "Workouts") return;
  return (
    url.value.searchParams.get("day") ??
    data.value?.program.days.find(
      (day) => url.value.hash === "#" + encodeURIComponent(day.name),
    )?.name
  );
});
const sportDetail = computed(() => url.value.searchParams.has("sportSession"));
const subpage = computed(
  () =>
    !primaryTabs.some((tab) => tab === active.value) ||
    !!programDay.value ||
    sportDetail.value,
);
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
const detailId = computed(() =>
  !props.settingsOnly ? url.value.searchParams.get("session") : null,
);
const limit = ref(15);

const sessions = computed(() => data.value?.sessions ?? []);
const nextWorkout = computed(() => {
  if (!data.value) return;
  const day = today(),
    overview = trainingOverview(data.value, day);
  return overview.planned.length && !overview.logged.length
    ? { name: overview.planned[0].name, day }
    : overview.next;
});
const nextDay = computed(() =>
  data.value?.program.days.find((day) => day.name === nextWorkout.value?.name),
);
const nextWorkoutLabel = computed(() =>
  nextWorkout.value?.day === today()
    ? "Next workout · Today"
    : "Next workout · " + dateLabel(nextWorkout.value?.day ?? null),
);
const otherDays = computed(
  () => data.value?.program.days.filter((day) => day !== nextDay.value) ?? [],
);
const daySummary = (day: Analytics["program"]["days"][number]) =>
  [day.weekday, number(day.sets) + " sets"].filter(Boolean).join(" · ");
const programMeta = computed(() => {
  const program = data.value?.program;
  return [
    program?.title,
    program?.currentWeek ? "Week " + program.currentWeek : "",
    program?.version,
  ]
    .filter(Boolean)
    .join(" · ");
});
const recentAdherence = computed(() =>
  sessions.value
    .filter((item) => item.adherence && item.adherence.prescribed > 0)
    .slice(0, 3),
);
const series = computed(() => exerciseHistory(sessions.value));
const slotSeries = computed(() => {
  const result = new Map<string, string>();
  for (const day of data.value?.program.days ?? []) {
    for (const slot of day.slots) {
      const match = programSlotSeries(slot, sessions.value);
      if (match) result.set(slot.id, match);
    }
  }
  return result;
});
const slotHref = (slot: Slot) => {
  const id = slotSeries.value.get(slot.id);
  return id ? exerciseHref(id) : undefined;
};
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
  (active.value === "Exercises" || !!detailId.value);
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
watch([canUseMedia, active, detailId], () => {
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
const strengthComparison = computed(() => {
  const result = latestSetImprovements(
    sessions.value,
    series.value,
    "strength",
  );
  const seen = new Set<string>();
  return result.improvements
    .filter((item) => {
      if (seen.has(item.exercise.series)) return false;
      seen.add(item.exercise.series);
      return true;
    })
    .slice(0, 3);
});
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
  sessions.value.find((item) => item.id === detailId.value),
);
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
  if (
    settings.value ||
    (!detailId.value &&
      ["Gym occupancy", "Sessions", "Movement"].includes(active.value))
  )
    return;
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
    () => url.value.searchParams.get("exercise"),
    () => url.value.searchParams.get("session"),
    () => url.value.searchParams.get("day"),
  ],
  ([, , exercise]) => {
    if (exercise) seriesId.value = exercise;
    limit.value = 15;
    referenceChoice.value = undefined;
    compareDays.value = false;
    improvementIndex.value = 0;
    void load();
  },
  { immediate: true },
);
async function showActivitySettings() {
  if (url.value.hash !== "#activity-settings") return;
  await nextTick();
  document.getElementById("activity-settings")?.scrollIntoView();
}
watch(() => url.value.hash, showActivitySettings);
onMounted(() => {
  void showActivitySettings();
});
</script>

<template>
  <component
    :is="settingsOnly ? 'div' : 'main'"
    :class="{
      'settings-embedded': settingsOnly,
      'training-detail-view': detailId || sportDetail,
    }"
    class="training-page account-page dashboard-page page-grid site-frame"
  >
    <PageHeader
      v-if="!settingsOnly && !detailId && !sportDetail"
      :title="settingsOnly ? 'Activity settings' : 'Activity'"
    >
      <template #actions>
        <a
          v-if="!subpage"
          class="toolbar-icon-button"
          href="/training?action=log#all-sessions"
          aria-label="Add activity"
          title="Add activity"
          @click="follow"
          ><AppIcon name="add" :size="22"
        /></a>
        <JsonExportButton
          v-if="!settingsOnly && active === 'Movement'"
          key="activity"
          scope="activity"
        />
        <JsonExportButton
          v-else-if="
            !settingsOnly &&
            active !== 'Movement' &&
            active !== 'Gym occupancy' &&
            active !== 'Sessions' &&
            data &&
            !settings
          "
          key="training"
          scope="training"
        />
        <a
          v-if="!settingsOnly"
          class="module-link"
          href="/more?settings=preferences"
          >Settings</a
        ></template
      >
    </PageHeader>
    <PageTabs
      v-if="!settingsOnly && !detailId && !subpage"
      class="training-tabs"
      label="Activity"
    >
      <a
        v-for="tab in primaryTabs"
        :key="tab"
        :href="href(tab)"
        :aria-current="active === tab ? 'location' : undefined"
        @click="follow"
        >{{ tab === "Workouts" ? "Training" : tab }}</a
      >
    </PageTabs>
    <div v-if="detailId" class="page-body workout-detail-page">
      <WorkoutDetail
        v-if="selected"
        :key="selected.id"
        :session="selected"
        :can-use-journal="
          appUser?.role === 'admin' || appGrants?.journal === true
        "
        :can-use-media="canUseMedia"
        :media-count="setCount"
        :media-href="(exercise, set) => mediaHref(selected, exercise, set)"
        :exercise-href="exerciseHref"
        :session-href="sessionHref"
        @navigate="follow"
      />
      <template v-else>
        <a
          href="/training#sessions"
          data-app-navigation="ignore"
          @click.prevent="contextualBack('/training#sessions')"
          >Back to sessions</a
        >
        <InlineNotice v-if="error" tone="error"
          >{{ error }}
          <button type="button" @click="load(true)">Retry</button></InlineNotice
        >
        <LoadingSkeleton
          v-else-if="!data"
          layout="list"
          label="Loading workout…"
        />
        <p v-else class="muted">Workout unavailable.</p>
      </template>
    </div>
    <div
      v-else
      :class="sportDetail ? 'workout-detail-page' : 'dashboard-stack'"
      class="page-body"
    >
      <a
        v-if="subpage && !settings && !sportDetail"
        class="workout-back"
        :href="href(active === 'Movement' ? 'Sessions' : 'Workouts')"
        data-app-navigation="ignore"
        @click.prevent="
          navigate(href(active === 'Movement' ? 'Sessions' : 'Workouts'), {
            restore: true,
            direction: 'back',
          })
        "
        ><AppIcon name="back" :size="18" />{{
          active === "Movement" ? "Sessions" : "Training"
        }}</a
      >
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
          <a href="/more?settings=preferences">Manage Activity settings</a>
        </section>
      </template>
      <GymOccupancyPage v-else-if="active === 'Gym occupancy'" />
      <SportsPage v-else-if="active === 'Sessions'" />
      <FitnessMedia
        v-else-if="active === 'Media'"
        area="training"
        :sessions="sessions"
        :context="mediaContext"
        @clear-context="navigate(href('Media'), { replace: true })"
      />
      <StepsPage v-else-if="active === 'Movement'" />
      <SleepPage v-else-if="active === 'Sleep'" />
      <InlineNotice v-else-if="error" tone="error"
        >{{ error }}
        <button type="button" @click="load(true)">Retry</button></InlineNotice
      >
      <LoadingSkeleton
        v-else-if="!data"
        :layout="active === 'Exercises' ? 'chart' : 'cards'"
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
          v-if="active === 'Workouts' && programDay"
          class="training-program dashboard-stack"
        >
          <p
            v-if="programMeta || updatedPlan"
            class="training-program-meta muted"
          >
            <span v-if="programMeta">{{ programMeta }}</span>
            <span v-if="updatedPlan">Updated {{ dateLabel(updatedPlan) }}</span>
          </p>
          <article
            v-for="day in data.program.days.filter(
              (item) => item.name === programDay,
            )"
            :id="day.name"
            :key="day.providerWorkoutId ?? day.name"
            class="dashboard-panel dashboard-inset"
          >
            <div class="training-plan-day-heading">
              <div>
                <h2>{{ day.name }}</h2>
                <small>{{ daySummary(day) }}</small>
                <small v-if="nextDay === day">{{ nextWorkoutLabel }}</small>
              </div>
            </div>
            <ol class="training-plan-slots">
              <li v-for="slot in day.slots" :key="slot.id">
                <a
                  v-if="slotHref(slot)"
                  :href="slotHref(slot)"
                  class="training-slot-link"
                  @click="follow"
                  ><strong>{{ slot.name }}</strong></a
                >
                <strong v-else>{{ slot.name }}</strong>
                <span>{{ programTargetLabel(slot) }}</span>
                <small v-if="slot.muscle || programNote(slot)">{{
                  [slot.muscle, programNote(slot)].filter(Boolean).join(" · ")
                }}</small>
              </li>
            </ol>
          </article>
          <p
            v-if="!data.program.days.some((day) => day.name === programDay)"
            class="muted"
          >
            Workout no longer in the active program.
          </p>
        </section>

        <div
          v-else-if="active === 'Workouts'"
          class="training-program dashboard-stack"
        >
          <section
            v-if="nextDay"
            :id="nextDay.name"
            class="dashboard-panel dashboard-inset training-next"
            aria-labelledby="next-workout-heading"
          >
            <a
              :href="programHref(nextDay.name)"
              class="training-plan-day-heading"
              @click="follow"
            >
              <div>
                <p class="widget-metric-label">{{ nextWorkoutLabel }}</p>
                <h2 id="next-workout-heading" class="home-number">
                  {{ nextDay.name }}
                </h2>
                <small>{{ daySummary(nextDay) }}</small>
              </div>
              <AppIcon name="right" :size="18" />
            </a>
            <ol class="training-plan-slots">
              <li v-for="slot in nextDay.slots" :key="slot.id">
                <a
                  v-if="slotHref(slot)"
                  :href="slotHref(slot)"
                  class="training-slot-link"
                  @click="follow"
                  ><strong>{{ slot.name }}</strong></a
                >
                <strong v-else>{{ slot.name }}</strong>
                <span>{{ programTargetLabel(slot) }}</span>
              </li>
            </ol>
          </section>
          <div class="training-columns">
            <div class="dashboard-stack">
              <section
                class="dashboard-panel dashboard-inset training-rows"
                aria-labelledby="program-heading"
              >
                <SectionHeading
                  heading-id="program-heading"
                  title="Current program"
                  ><span v-if="data.program.days.length"
                    >{{ data.program.days.length }} days ·
                    {{ number(data.program.sets) }} sets</span
                  ></SectionHeading
                >
                <p
                  v-if="programMeta || updatedPlan"
                  class="training-program-meta muted"
                >
                  <span v-if="programMeta">{{ programMeta }}</span>
                  <span v-if="updatedPlan"
                    >Updated {{ dateLabel(updatedPlan) }}</span
                  >
                </p>
                <a
                  v-for="day in otherDays"
                  :id="day.name"
                  :key="day.providerWorkoutId ?? day.name"
                  :href="programHref(day.name)"
                  class="activity-session-link"
                  @click="follow"
                >
                  <div>
                    <strong>{{ day.name }}</strong><small>{{
                      daySummary(day)
                    }}</small
                    ><small v-if="day.slots.length">{{
                      day.slots.map((slot) => slot.name).join(", ")
                    }}</small>
                  </div>
                  <AppIcon name="right" :size="18" />
                </a>
                <p v-if="!data.program.days.length" class="muted">
                  No active program slots are available.
                </p>
                <details v-if="data.program.versions.length" class="muted">
                  <summary>
                    Program versions<template v-if="data.program.versionCount">
                      · {{ data.program.versionCount }}</template
                    >
                  </summary>
                  <ul>
                    <li v-for="version in data.program.versions" :key="version">
                      {{ version }}
                    </li>
                  </ul>
                </details>
              </section>
            </div>
            <div class="dashboard-stack">
              <section
                class="dashboard-panel dashboard-inset training-rows"
                aria-labelledby="performance-heading"
              >
                <SectionHeading
                  heading-id="performance-heading"
                  title="Performance"
                  ><a :href="href('Exercises')" @click="follow"
                    >All exercises</a
                  ></SectionHeading
                >
                <a
                  v-for="item in strengthComparison"
                  :key="item.exercise.series + ':' + item.order"
                  :href="exerciseHref(item.exercise.series)"
                  class="activity-session-link"
                  @click="follow"
                >
                  <div>
                    <strong>{{ item.exercise.name }}</strong><small>{{
                      comparedSetLabel(item.current, item.exercise)
                    }}</small>
                  </div>
                  <small class="training-row-value"
                    ><strong>{{
                      improvementPercent.format(item.change)
                    }}</strong>
                    {{ item.metric }}</small
                  >
                </a>
                <p v-if="!strengthComparison.length" class="muted">
                  No recent comparable strength improvements.
                </p>
              </section>
              <section
                class="dashboard-panel dashboard-inset training-rows"
                aria-labelledby="adherence-heading"
              >
                <SectionHeading
                  heading-id="adherence-heading"
                  title="Plan adherence"
                  ><span v-if="recentAdherence.length"
                    >Recent sessions</span
                  ></SectionHeading
                >
                <a
                  v-for="item in recentAdherence"
                  :key="item.id"
                  :href="sessionHref(item.id)"
                  class="activity-session-link"
                  @click="follow"
                >
                  <div>
                    <strong>{{ sessionLabel(item) }}</strong><small>{{
                      dateLabel(sessionDay(item))
                    }}</small>
                  </div>
                  <small class="training-row-value"
                    ><strong
                      >{{ item.adherence!.matched }}/{{
                        item.adherence!.prescribed
                      }}</strong
                    >
                    sets</small
                  >
                </a>
                <p v-if="!recentAdherence.length" class="muted">
                  No comparable plan sessions yet.
                </p>
              </section>
              <section
                class="dashboard-panel dashboard-inset training-rows training-links"
                aria-label="More training pages"
              >
                <a
                  :href="href('Gym occupancy')"
                  class="activity-session-link"
                  @click="follow"
                  ><strong>Gym occupancy</strong
                  ><AppIcon name="right" :size="18"
                /></a>
                <a
                  v-if="canUseMedia"
                  :href="href('Media')"
                  class="activity-session-link"
                  @click="follow"
                  ><strong>Training media</strong
                  ><AppIcon name="right" :size="18"
                /></a>
              </section>
            </div>
          </div>
        </div>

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
