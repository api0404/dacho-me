<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import WeeklyActivityChart from "./WeeklyActivityChart.vue";
import { computed, onMounted, ref } from "vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { apiJson } from "../../shared/api";
import PageToolbar from "../../shared/PageToolbar.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { today, formatDay } from "../nutrition/types";
import { dateAt, trainingOverview } from "../home/model";
import { sessionDay, sessionLabel, type Analytics } from "../training/model";
import { average, completeDay, type ActivityHistory } from "./model";
import "./activity.css";
const props = defineProps<{ data?: Analytics; error?: string }>();
const emit = defineEmits<{ retry: [] }>();
const day = ref(today());
const movement = ref<ActivityHistory>();
const movementError = ref("");
const reading = ref(false);
const refresh = useRecordRefresh({
  domains: ["activity"],
  isActive: () => location.pathname.startsWith("/training"),
  canRefresh: () => !reading.value,
  load,
});
async function load() {
  const freshnessVersion = refresh.freshness.capture();
  reading.value = true;
  movementError.value = "";
  try {
    movement.value = await apiJson<ActivityHistory>(
      "/activity/history?days=98",
    );
    refresh.freshness.markFresh(freshnessVersion);
  } catch (cause) {
    movementError.value =
      cause instanceof Error ? cause.message : "Could not refresh movement.";
  } finally {
    reading.value = false;
  }
}
const monday = computed(() =>
  dateAt(day.value, -(new Date(day.value + "T12:00:00Z").getUTCDay() + 6) % 7),
);
const usable = computed(() => props.data && !props.data.omitted);
const schedule = computed(
  () => !!props.data && trainingOverview(props.data, today()).scheduled,
);
const calendar = computed(() =>
  Array.from({ length: 7 }, (_, index) => {
    const date = dateAt(monday.value, index),
      future = date > today();
    const overview = props.data
      ? trainingOverview(props.data, date)
      : undefined;
    const steps = movement.value?.days.find((item) => item.day === date);
    return {
      date,
      future,
      overview,
      steps,
      sessions: usable.value ? (overview?.logged ?? []) : [],
    };
  }),
);
const observed = computed(() =>
  calendar.value.flatMap((row) =>
    !row.future && row.steps ? [row.steps] : [],
  ),
);
const full = computed(() => observed.value.filter(completeDay));
const workouts = computed(() =>
  calendar.value.flatMap((row) => (row.future ? [] : row.sessions)),
);
const planned = computed(() =>
  schedule.value
    ? calendar.value.reduce(
        (sum, row) => sum + (row.overview?.planned.length ?? 0),
        0,
      )
    : null,
);
const timed = computed(() =>
  workouts.value.filter((session) => session.durationSeconds != null),
);
const seconds = computed(() =>
  usable.value
    ? timed.value.length
      ? timed.value.reduce((sum, session) => sum + session.durationSeconds!, 0)
      : workouts.value.length
        ? null
        : 0
    : null,
);
const upcoming = computed(() => {
  if (!props.data) return;
  const overview = trainingOverview(props.data, today());
  return overview.planned.length && !overview.logged.length
    ? { name: overview.planned[0].name, day: today() }
    : overview.next;
});
const latest = computed(() =>
  usable.value
    ? [...props.data!.sessions]
        .filter((item) => sessionDay(item) && sessionDay(item)! <= today())
        .sort((a, b) =>
          (b.completedAt || b.startedAt || b.day || "").localeCompare(
            a.completedAt || a.startedAt || a.day || "",
          ),
        )[0]
    : undefined,
);
const count = (value: number | null | undefined) =>
  value == null ? "—" : Math.round(value).toLocaleString();
const duration = (value: number | null | undefined) => {
  if (value == null) return "—";
  const minutes = Math.round(value / 60);
  return (
    (minutes >= 60 ? Math.floor(minutes / 60) + "h " : "") +
    (minutes % 60) +
    "min"
  );
};
const sessionUrl = (id: string) =>
  "/training?session=" + encodeURIComponent(id) + "#sessions";
onMounted(load);
</script>
<template>
  <div class="dashboard-stack activity-combined" :aria-busy="!data && !error">
    <PageToolbar
      :title="
        monday <= today() && dateAt(monday, 6) >= today()
          ? 'This week'
          : 'Week of ' + formatDay(monday)
      "
      ><DatePicker
        v-model="day"
        label="Activity overview date"
        :max="today()"
        toolbar
    /></PageToolbar>
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="emit('retry')">Retry</button></InlineNotice
    >
    <InlineNotice v-if="movementError" tone="error"
      >{{ movementError }}
      <button type="button" :disabled="reading" @click="load">
        Refresh movement
      </button></InlineNotice
    >
    <dl class="activity-summary activity-combined-summary">
      <div class="dashboard-stat">
        <dt>Daily average steps</dt>
        <dd>{{ count(average(full)) }}</dd>
        <small
          >{{ full.length }} complete
          {{ full.length === 1 ? "day" : "days" }}</small
        >
      </div>
      <div class="dashboard-stat">
        <dt>Weekly steps</dt>
        <dd>
          {{
            observed.length
              ? count(observed.reduce((sum, row) => sum + row.steps, 0))
              : "—"
          }}
        </dd>
        <small
          >{{ observed.length }}
          {{ observed.length === 1 ? "day" : "days" }} recorded</small
        >
      </div>
      <div class="dashboard-stat">
        <dt>Workouts</dt>
        <dd>
          {{ usable ? workouts.length : "—"
          }}<small v-if="planned !== null"> / {{ planned }}</small>
        </dd>
        <small>{{
          planned === null
            ? "completed · no weekly schedule"
            : "completed / planned"
        }}</small
        ><progress
          v-if="usable && planned"
          :value="Math.min(workouts.length, planned)"
          :max="planned"
          aria-label="Weekly workout goal progression"
        />
      </div>
      <div class="dashboard-stat">
        <dt>Recorded training</dt>
        <dd>{{ duration(seconds) }}</dd>
        <small>{{
          usable
            ? timed.length + "/" + workouts.length + " timed sessions"
            : "No training data"
        }}</small>
      </div>
    </dl>
    <WeeklyActivityChart
      :days="calendar"
      :average="average(full)"
      :scheduled="!!schedule"
    />
    <PageToolbar title="All sports"><a href="/training#all-sessions">Sessions and activity recording</a></PageToolbar>
    <div class="activity-next-latest">
      <section class="dashboard-panel dashboard-inset">
        <h2>Next workout</h2>
        <a
          v-if="upcoming"
          :href="
            '/training?day=' + encodeURIComponent(upcoming.name) + '#program'
          "
          >{{ upcoming.name }} · {{ formatDay(upcoming.day) }}</a
        >
        <p v-else class="muted">No dated workout scheduled.</p>
      </section>
      <section class="dashboard-panel dashboard-inset">
        <h2>Latest session</h2>
        <template v-if="latest"
          ><a :href="sessionUrl(latest.id)">{{ sessionLabel(latest) }}</a>
          <p class="muted">
            {{ formatDay(sessionDay(latest)!) }} ·
            {{ duration(latest.durationSeconds) }}
          </p></template
        >
        <p v-else class="muted">No session available.</p>
      </section>
    </div>
  </div>
</template>
