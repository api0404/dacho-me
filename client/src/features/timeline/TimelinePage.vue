<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { formatDuration, formatWeight } from "../../shared/format";
import { computed, ref, watch } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import DatePicker from "../../shared/DatePicker.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { apiJson } from "../../shared/api";
import {
  calendarDay,
  accountTimezone,
  shiftDay,
  weekStart,
} from "../../shared/calendar";
import { locationUrl, navigate } from "../../shared/navigation";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { appUser } from "../../shared/mobile/access";
import TimelineDay from "./TimelineDay.vue";
import {
  labels,
  sourceIcons,
  type Day,
  type Report,
  type Source,
} from "./model";
import "./timeline.css";

const root = "/more?view=timeline";
const isTimeline = () =>
  locationUrl.value.searchParams.get("view") === "timeline";
const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
const day = computed(() => {
  const value = locationUrl.value.searchParams.get("day");
  return value && isDate(value) ? value : calendarDay();
});
const mode = computed(() =>
  locationUrl.value.searchParams.get("mode") === "week" ? "week" : "day",
);
const from = computed(() =>
  mode.value === "week" ? weekStart(day.value) : day.value,
);
const to = computed(() =>
  mode.value === "week" ? shiftDay(from.value, 6) : from.value,
);
const report = ref<Report>();
const loading = ref(false);
const error = ref("");
const hidden = ref<Source[]>([]);
const showEmpty = ref(false);
let generation = 0;

function go(date: string, view = mode.value) {
  if (isDate(date))
    navigate(root + "&day=" + date + (view === "week" ? "&mode=week" : ""));
}
async function load() {
  const token = ++generation;
  const owner = appUser.value?.id;
  if (!owner || !isTimeline()) {
    report.value = undefined;
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = "";
  const revision = refresh.freshness.capture();
  try {
    const result = await apiJson<Report>(
      "/timeline?from=" +
        from.value +
        "&to=" +
        to.value +
        (mode.value === "week" ? "&mode=summary" : ""),
      { cache: "no-store" },
    );
    if (token === generation && owner === appUser.value?.id) {
      report.value = result;
      refresh.freshness.markFresh(revision);
    }
  } catch (cause) {
    if (token === generation) {
      report.value = undefined;
      error.value = errorMessage(cause, "Could not load timeline.");
    }
  } finally {
    if (token === generation) loading.value = false;
  }
}
const refresh = useRecordRefresh({
  domains: [
    "nutrition",
    "weight",
    "training",
    "activity",
    "journal",
    "places",
    "digital-activity",
  ],
  isActive: isTimeline,
  load,
  maxAge: 30_000,
});
watch(
  [from, to, accountTimezone, () => appUser.value?.id, isTimeline],
  () => {
    report.value = undefined;
    void load();
  },
  { immediate: true },
);

const pastDays = computed(
  () => report.value?.days.filter((date) => !date.future).reverse() ?? [],
);
const current = computed(() => report.value?.days[0]);
const sources = computed(
  () =>
    report.value?.availableSources.filter(
      (source) => !hidden.value.includes(source),
    ) ?? [],
);
function toggle(source: Source) {
  hidden.value = hidden.value.includes(source)
    ? hidden.value.filter((item) => item !== source)
    : [...hidden.value, source];
}
const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dateLabel = (date: string) =>
  dateFormat.format(new Date(date + "T12:00:00Z"));
const value = (date: Day, source: Source, key: string) =>
  date.summaries[source]?.[key] ?? null;
const summaryFields = [
  {
    source: "sleep",
    label: "Sleep",
    key: "sleepSeconds",
    format: formatDuration,
  },
  {
    source: "digital",
    label: "Estimated computer activity",
    key: "estimatedSeconds",
    format: formatDuration,
  },
  {
    source: "nutrition",
    label: "Energy intake",
    key: "kcal",
    format: (n: number | null) =>
      n == null ? "—" : Math.round(n).toLocaleString() + " kcal",
  },
  {
    source: "activity",
    label: "Timed activity",
    key: "elapsedSeconds",
    format: formatDuration,
  },
  {
    source: "body",
    label: "Weight",
    key: "kg",
    format: (n: number | null) => (n == null ? "—" : formatWeight(n) + " kg"),
  },
  {
    source: "places",
    label: "Time in known zones",
    key: "trackedSeconds",
    format: formatDuration,
  },
] as const;
const weeklySummaryFields = computed(() =>
  summaryFields.filter(
    (field) =>
      sources.value.includes(field.source) &&
      (showEmpty.value ||
        report.value?.days.some(
          (date) => value(date, field.source, field.key) != null,
        )),
  ),
);
</script>

<template>
  <main class="account-page dashboard-page page-grid site-frame timeline-page">
    <PageHeader title="Timeline" />
    <div class="page-body dashboard-stack">
      <PageToolbar title="History" class="timeline-toolbar">
        <button
          type="button"
          aria-label="Previous period"
          @click="go(shiftDay(day, mode === 'week' ? -7 : -1))"
        >
          ‹
        </button>
        <DatePicker
          :model-value="day"
          label="Timeline date"
          toolbar
          @update:model-value="go"
        />
        <button
          type="button"
          aria-label="Next period"
          @click="go(shiftDay(day, mode === 'week' ? 7 : 1))"
        >
          ›
        </button>
        <button type="button" @click="go(calendarDay())">Today</button>
        <button
          type="button"
          :aria-pressed="mode === 'day'"
          @click="go(day, 'day')"
        >
          Day
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'week'"
          @click="go(day, 'week')"
        >
          Week
        </button>
      </PageToolbar>
      <p v-if="error" role="alert">
        {{ error }} <button type="button" @click="load">Retry</button>
      </p>
      <p v-else-if="loading && !report" class="muted" role="status">
        Loading timeline…
      </p>
      <template v-if="report">
        <div
          class="timeline-filters"
          role="group"
          aria-label="Timeline sources"
        >
          <button
            v-for="source in report.availableSources"
            :key="source"
            type="button"
            :aria-pressed="sources.includes(source)"
            :data-source="source"
            @click="toggle(source)"
          >
            <AppIcon :name="sourceIcons[source]" :size="16" />{{
              labels[source]
            }}
          </button>
          <button
            v-if="mode === 'week'"
            type="button"
            class="timeline-empty-toggle"
            :aria-pressed="showEmpty"
            @click="showEmpty = !showEmpty"
          >
            {{ showEmpty ? "Hide empty rows" : "Show empty rows" }}
          </button>
        </div>
        <p
          v-for="source in report.sources.filter(
            (source) => source.status === 'error',
          )"
          :key="source.source"
          role="status"
          class="muted"
        >
          {{ labels[source.source] }} unavailable for this range.
          <button type="button" @click="load">Retry</button>
        </p>
        <TimelineDay
          v-if="mode === 'day' && current && appUser"
          :key="current.day"
          :day="current"
          :timezone="report.timezone"
          :sources="sources"
          :hidden="hidden"
          :owner="appUser.id"
          :title="dateLabel(current.day)"
          @restore-sources="hidden = $event"
        />
        <section
          v-else-if="mode === 'week'"
          class="dashboard-panel dashboard-inset timeline-week"
        >
          <h2>Week overview</h2>
          <button
            v-for="date in pastDays"
            :key="date.day"
            type="button"
            class="timeline-week-row"
            @click="go(date.day, 'day')"
          >
            <strong>{{ dateLabel(date.day) }}</strong>
            <span v-for="field in weeklySummaryFields" :key="field.source">
              <small class="muted">{{ field.label }}</small>{{
                field.format(value(date, field.source, field.key))
              }}
            </span>
            <span aria-hidden="true">›</span>
          </button>
          <p v-if="!pastDays.length" class="muted">
            This week is in the future.
          </p>
        </section>
      </template>
    </div>
  </main>
</template>
