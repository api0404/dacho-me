<script setup lang="ts">
import { computed, ref } from "vue";
import { formatNumber, formatDate } from "../../shared/format";
import { completeDay, observedHours, type ActivityDay } from "./model";
import { sessionLabel, type Session } from "../training/model";
const props = defineProps<{
  days: {
    date: string;
    future: boolean;
    steps?: ActivityDay;
    sessions: Session[];
    overview?: { planned: { name: string }[] };
  }[];
  average: number | null;
  scheduled: boolean;
}>();
const selected = ref<string>();
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const rows = computed(() =>
  props.days.map((row, index) => ({
    ...row,
    label: weekdays[index],
    value:
      !row.future && row.steps && observedHours(row.steps) > 0
        ? row.steps.steps
        : null,
    partial: !!row.steps && !completeDay(row.steps),
    planned: props.scheduled ? row.overview?.planned[0] : undefined,
  })),
);
const ceiling = computed(
  () => Math.max(1, ...rows.value.map((row) => row.value ?? 0)) * 1.12,
);
const chosen = computed(() =>
  rows.value.find((row) => row.date === selected.value),
);
const period = computed(() => {
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const first = props.days[0],
    last = props.days.at(-1);
  return first && last
    ? date.format(new Date(first.date + "T12:00:00Z")) +
        " – " +
        date.format(new Date(last.date + "T12:00:00Z"))
    : "";
});
const description = (row: (typeof rows.value)[number]) =>
  formatDate(row.date) +
  " · " +
  (row.future
    ? "Upcoming"
    : row.value == null
      ? "No step data"
      : formatNumber(row.value, 0) + " steps" + (row.partial ? " so far" : ""));
const sessionUrl = (id: string) =>
  "/training?session=" + encodeURIComponent(id) + "#sessions";
</script>
<template>
  <figure
    class="weekly-activity dashboard-panel dashboard-inset"
    aria-label="Weekly steps and workouts"
  >
    <header class="dashboard-heading">
      <h2>Weekly activity</h2>
      <span>{{ period }}</span>
    </header>
    <div
      class="weekly-activity-plot"
      :style="{ '--weekly-average': average == null ? 0 : average / ceiling }"
    >
      <span
        v-if="average != null"
        class="weekly-average-line"
        aria-hidden="true"
      ></span>
      <ol class="weekly-activity-bars">
        <li v-for="row in rows" :key="row.date">
          <button
            type="button"
            class="weekly-step-bar"
            :class="{
              'is-partial': row.partial,
              'is-missing': row.value == null && !row.future,
            }"
            :aria-label="description(row)"
            :aria-pressed="selected === row.date"
            :title="description(row)"
            @click="selected = selected === row.date ? undefined : row.date"
          >
            <span
              v-if="row.value != null"
              :style="{ height: (row.value / ceiling) * 100 + '%' }"
            ></span>
          </button>
          <span class="weekly-weekday">{{ row.label }}</span>
          <div class="weekly-workout-marker">
            <a
              v-if="row.sessions.length"
              :href="sessionUrl(row.sessions[0].id)"
              :aria-label="
                formatDate(row.date) + ' · ' + sessionLabel(row.sessions[0])
              "
              :title="sessionLabel(row.sessions[0])"
              ><i class="weekly-completed-dot"></i
            ></a>
            <a
              v-else-if="row.planned"
              :href="
                '/training?day=' +
                encodeURIComponent(row.planned.name) +
                '#program'
              "
              :aria-label="
                formatDate(row.date) + ' · ' + row.planned.name + ' planned'
              "
              :title="row.planned.name + ' · planned'"
              ><i class="weekly-planned-dot"></i
            ></a>
          </div>
        </li>
      </ol>
    </div>
    <figcaption class="weekly-activity-legend">
      <span><i class="weekly-steps-key"></i>Steps</span
      ><span
        v-if="average != null"
        :title="formatNumber(average, 0) + ' steps/day'"
        ><i class="weekly-average-key"></i>Average</span
      ><span><i class="weekly-completed-dot"></i>Completed</span
      ><span><i class="weekly-planned-dot"></i>Planned</span>
    </figcaption>
    <p v-if="chosen" class="weekly-day-value" role="status">
      {{ description(chosen) }}
    </p>
  </figure>
</template>
<style>
.weekly-activity {
  --weekly-bar-height: clamp(100px, 26vw, 150px);
  min-width: 0;
}
.weekly-activity .dashboard-heading span {
  color: var(--muted);
  font-size: 0.8rem;
}
.weekly-activity-plot {
  position: relative;
  margin-top: 16px;
}
.weekly-activity-bars {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: clamp(6px, 2.4vw, 20px);
  padding: 0;
  margin: 0;
  list-style: none;
}
.weekly-activity-bars li {
  display: grid;
  justify-items: center;
  gap: 6px;
  min-width: 0;
}
.weekly-activity .weekly-step-bar {
  position: relative;
  width: 100%;
  height: var(--weekly-bar-height);
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: var(--panel-hover);
  overflow: hidden;
}
.weekly-step-bar > span {
  position: absolute;
  inset: auto 0 0;
  min-height: 2px;
  background: var(--muted);
  border-radius: 6px;
  pointer-events: none;
}
.weekly-step-bar.is-partial > span {
  opacity: 0.55;
}
.weekly-activity .weekly-step-bar.is-missing {
  outline: 1px dashed var(--line);
  outline-offset: -1px;
}
.weekly-activity .weekly-step-bar[aria-pressed="true"] {
  outline: 1px solid var(--text);
  outline-offset: 2px;
}
.weekly-average-line {
  position: absolute;
  top: calc(var(--weekly-bar-height) * (1 - var(--weekly-average)));
  inset-inline: 0;
  border-top: 1px dashed var(--muted);
  opacity: 0.7;
  z-index: 1;
  pointer-events: none;
}
.weekly-weekday {
  color: var(--muted);
  font-size: 0.75rem;
}
.weekly-workout-marker {
  height: 32px;
  display: grid;
  place-items: center;
}
.weekly-workout-marker a {
  display: grid;
  place-items: center;
  min-width: 32px;
  min-height: 32px;
  border-radius: 6px;
}
.weekly-completed-dot,
.weekly-planned-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: none;
}
.weekly-completed-dot {
  background: var(--success);
}
.weekly-planned-dot {
  border: 1.5px solid var(--muted);
}
.weekly-activity-legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  column-gap: 6px;
  row-gap: 2px;
  margin-top: 4px;
  color: var(--muted);
  font-size: 0.75rem;
  line-height: 1.25;
}
.weekly-activity-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.weekly-steps-key {
  width: 10px;
  height: 10px;
  background: var(--muted);
  border-radius: 2px;
}
.weekly-average-key {
  width: 14px;
  border-top: 1px dashed var(--muted);
}
.weekly-day-value {
  margin: 8px 0 0;
  font-size: 0.8rem;
}
@media (max-width: 375px) {
  .weekly-activity-legend {
    font-size: 0.7rem;
    column-gap: 4px;
  }
  .weekly-activity-legend span {
    gap: 3px;
  }
}
</style>
