<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import PlacesDistribution from "./PlacesDistribution.vue";
import PlacesMobility from "./PlacesMobility.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { duration, stampLabel, type Analysis, type Zone } from "./model";
const props = defineProps<{
  analysis: Analysis;
  zones: Zone[];
  trainingAvailable: boolean;
  query: string;
}>();
const filtered = computed(() => {
  const query = new URLSearchParams(props.query);
  return query.has("zone") || query.has("category");
});
type Match = {
  id: string;
  name: string;
  zone: string;
  start: number;
  workout: number;
  visit: number;
  method: string;
};
type Comparison = { available: boolean; matches: Match[] };
const training = ref<Comparison>(),
  busy = ref(false),
  error = ref("");
const hasTraining = computed(
  () =>
    props.trainingAvailable &&
    props.analysis.byZone.some(
      (row) =>
        row.count > 0 &&
        (row.category === "Training" ||
          props.zones.some(
            (zone) => zone.id === row.id && zone.category === "Training",
          )),
    ),
);
watch(
  () => [props.query, hasTraining.value] as const,
  async ([query, enabled], _, cleanup) => {
    training.value = undefined;
    error.value = "";
    busy.value = false;
    if (!enabled) return;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    busy.value = true;
    try {
      const result = await apiJson<Comparison>("/places/training?" + query, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!controller.signal.aborted) training.value = result;
    } catch (cause) {
      if (!controller.signal.aborted)
        error.value =
          cause instanceof Error
            ? cause.message
            : "Could not compare workouts.";
    } finally {
      if (!controller.signal.aborted) busy.value = false;
    }
  },
  { immediate: true },
);
const days = computed(() => props.analysis.periods.daily ?? []);
const periodRows = computed(() => {
  const data = props.analysis.periods;
  if (days.value.length <= 31)
    return days.value.map((day) => ({
      label: day.day,
      known: day.known,
      movement: day.movement,
      unknown: day.unknown,
      unclassified: day.unclassified ?? 0,
      uncertain: day.uncertain ?? 0,
    }));
  const groups = days.value.length <= 98 ? data.weeks : data.months;
  return groups.map(([label, known]) => ({
    label,
    known,
    movement: 0,
    unknown: 0,
    unclassified: 0,
    uncertain: 0,
  }));
});
const scale = computed(() =>
  Math.max(
    1,
    ...periodRows.value.map(
      (row) =>
        row.known +
        row.movement +
        row.unknown +
        row.unclassified +
        row.uncertain,
    ),
  ),
);
function dayLabel(day: string) {
  if (day.length === 7)
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(day + "-01T00:00:00Z"));
  return new Intl.DateTimeFormat(undefined, {
    weekday: days.value.length <= 7 ? "short" : undefined,
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(day + "T00:00:00Z"));
}
</script>
<template>
  <section class="places-section places-panel dashboard-panel dashboard-inset">
    <PlacesDistribution :analysis="analysis" :zones="zones" />
    <div v-if="analysis.byMunicipality?.length" class="places-section">
      <h3>Unassigned time by municipality</h3>
      <div
        v-for="area in analysis.byMunicipality"
        :key="area.name"
        class="places-entry"
      >
        <span>{{ area.name }}</span><strong>{{
          duration(area.duration)
        }}</strong>
      </div>
    </div>
  </section>
  <section
    v-if="analysis.from !== analysis.to && periodRows.length"
    class="places-section places-panel dashboard-panel dashboard-inset"
    aria-label="Time over period"
  >
    <h2>
      {{
        days.length <= 31
          ? "Time by day"
          : days.length <= 98
            ? "Time by week"
            : "Time by month"
      }}
    </h2>
    <div class="places-period-chart">
      <div
        v-for="row in periodRows"
        :key="row.label"
        class="places-period-chart-row"
      >
        <small>{{ dayLabel(row.label) }}</small>
        <div class="places-distribution-track" aria-hidden="true">
          <span
            class="period-known"
            :style="{ width: (row.known / scale) * 100 + '%' }"
          ></span>
          <span
            class="places-time-movement"
            :style="{ width: (row.movement / scale) * 100 + '%' }"
          ></span>
          <span
            class="places-time-unclassified"
            :style="{ width: (row.unclassified / scale) * 100 + '%' }"
          ></span>
          <span
            class="places-time-uncertain"
            :style="{ width: (row.uncertain / scale) * 100 + '%' }"
          ></span>
          <span
            class="places-time-unknown"
            :style="{ width: (row.unknown / scale) * 100 + '%' }"
          ></span>
        </div>
        <strong>{{ duration(row.known) }}</strong>
        <span class="places-period-accessible" v-if="days.length <= 31"
          >{{ duration(row.movement) }} estimated movement,
          {{ duration(row.unclassified) }} unclassified,
          {{ duration(row.uncertain) }} insufficient evidence,
          {{ duration(row.unknown) }} unknown / filtered</span
        >
      </div>
    </div>
    <div v-if="days.length <= 31" class="places-coverage">
      <small><i class="period-known" /> In zones</small
      ><small><i class="places-time-movement" /> Est. travel</small
      ><small><i class="places-time-unclassified" /> Unclassified</small
      ><small
        ><i class="places-time-unknown" />
        {{ filtered ? "Unclear or filtered" : "Unclear" }}</small
      >
    </div>
    <dl
      v-if="
        analysis.periods.weekdayAverage !== null ||
        analysis.periods.weekendAverage !== null
      "
      class="places-history-stats places-comparison-stats"
    >
      <div v-if="analysis.periods.weekdayAverage !== null">
        <dt>Weekday avg.</dt>
        <dd>{{ duration(analysis.periods.weekdayAverage) }}</dd>
      </div>
      <div v-if="analysis.periods.weekendAverage !== null">
        <dt>Weekend avg.</dt>
        <dd>{{ duration(analysis.periods.weekendAverage) }}</dd>
      </div>
    </dl>
    <small
      >Time in zones, including inferred visits. Partial or untracked days
      remain in the selected-period averages.</small
    >
  </section>
  <section
    class="places-section places-panel dashboard-panel dashboard-inset"
    aria-label="Mobility analytics"
  >
    <h2>Mobility</h2>
    <PlacesMobility :data="analysis.mobility" />
  </section>
  <section
    v-if="hasTraining"
    class="places-section places-panel dashboard-panel dashboard-inset"
    aria-label="Training visits"
  >
    <h2>Training visits</h2>
    <small>Timed workouts fully contained in a Training-zone visit.</small>
    <small v-if="busy" role="status">Matching workouts…</small>
    <InlineNotice v-else-if="error" tone="error" role="alert">{{
      error
    }}</InlineNotice>
    <p v-else-if="training && !training.available" class="muted">
      No available Training log.
    </p>
    <p v-else-if="training && !training.matches.length" class="muted">
      No matching workouts in this range.
    </p>
    <ul v-else-if="training" class="places-list">
      <li
        v-for="match in training.matches"
        :key="match.id"
        class="places-entry"
      >
        <div>
          <a :href="'/training?session=' + encodeURIComponent(match.id)">{{
            match.name
          }}</a><small
            >{{ match.zone }} ·
            {{ stampLabel(match.start, analysis.timezone) }}</small
          >
        </div>
        <small
          >{{ duration(match.workout) }} workout ·
          {{ duration(match.visit) }} visit ({{ match.method }})</small
        >
      </li>
    </ul>
  </section>
</template>
