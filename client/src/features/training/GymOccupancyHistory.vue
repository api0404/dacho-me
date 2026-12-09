<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { downloadJson } from "../../shared/downloadJson";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import type { ForecastAccuracy, OccupancyHistory } from "./occupancy-model";

const props = defineProps<{
  studio: { id: number; name: string; timeZone: string };
  accuracy: ForecastAccuracy[];
}>();
const timeZone = props.studio.timeZone;
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short" });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const clockWithZone = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset" });
const date = ref(calendar.format(Date.now()));
const firstDate = ref<string>();
const today = ref(date.value);
const lead = ref(55);
const history = ref<OccupancyHistory>();
const failed = ref(false);
const revision = ref(0);
const exportFrom = ref<string>();
const exportTo = ref<string>();
const exporting = ref(false);
const exportError = ref("");
const overall = computed(() => props.accuracy.find(score => score.leadMinutes === lead.value));
const rows = computed(() => history.value?.slots.filter(slot => slot.recorded !== null) ?? []);
const showProvider = computed(() => rows.value.some(slot => slot.provider !== null));
const duplicateHours = computed(() => {
  const hours = history.value?.slots.map(slot => clock.format(slot.start)) ?? [];
  return new Set(hours.filter((hour, index) => hours.indexOf(hour) < index));
});
function time(start: number) {
  const label = clock.format(start);
  return duplicateHours.value.has(label) ? clockWithZone.format(start) : label;
}
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat("en", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
const percent = (value: number | null) => value === null ? "—" : oneDecimal.format(value) + "%";
const points = (value: number, withSign = false) => (withSign ? signed : oneDecimal).format(value) + " pp";

function chooseDate(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.value && input.validity.valid) date.value = input.value;
  else input.value = date.value;
}

function moveDay(step: number) {
  const target = new Date(Date.parse(date.value) + step * 86_400_000).toISOString().slice(0, 10);
  if (target <= today.value && (!firstDate.value || target >= firstDate.value)) date.value = target;
}

async function exportRange() {
  const from = exportFrom.value ?? date.value;
  const to = exportTo.value ?? date.value;
  const query = new URLSearchParams({ studioId: String(props.studio.id), from, to, lead: String(lead.value) });
  exporting.value = true;
  exportError.value = "";
  try {
    const data = await apiJson<unknown>("/training/occupancy/export?" + query, { cache: "no-store" });
    downloadJson(data, `dacho-occupancy-${from}-to-${to}.json`);
  } catch (cause) {
    exportError.value = cause instanceof Error ? cause.message : "Could not export occupancy history.";
  } finally {
    exporting.value = false;
  }
}

watch([date, lead, revision], async ([day, minutes], _, onCleanup) => {
  history.value = undefined;
  failed.value = false;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const query = new URLSearchParams({ studioId: String(props.studio.id), date: day, lead: String(minutes) });
  try {
    const result = await apiJson<OccupancyHistory>("/training/occupancy/history?" + query, {
      cache: "no-store", signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    history.value = result;
    today.value = result.today;
    firstDate.value = result.firstDate ?? undefined;
  } catch {
    if (!controller.signal.aborted) failed.value = true;
  }
}, { immediate: true });
</script>

<template>
  <section class="dashboard-panel dashboard-inset occupancy-history">
    <PageToolbar title="Occupancy history">
      <div class="occupancy-day-controls">
        <button type="button" aria-label="Previous day" :disabled="!!firstDate && date <= firstDate" @click="moveDay(-1)">
          <AppIcon name="back" :size="18" />
        </button>
        <DatePicker aria-label="History date" :model-value="date" :min="firstDate" :max="today" @change="chooseDate" />
        <button type="button" aria-label="Next day" :disabled="date >= today" @click="moveDay(1)">
          <AppIcon name="right" :size="18" />
        </button>
      </div>
      <label>Forecast lead
        <select v-model.number="lead">
          <option :value="55">55 min ahead</option>
          <option :value="175">2 h 55 min ahead</option>
        </select>
      </label>
    </PageToolbar>
    <p class="muted occupancy-method">Times in {{ timeZone.replaceAll("_", " ") }}. Recorded values are hourly averages.</p>
    <InlineNotice v-if="failed" tone="error">
      Could not load occupancy history. <button type="button" @click="revision++">Retry</button>
    </InlineNotice>
    <LoadingSkeleton v-else-if="!history" layout="chart" label="Loading occupancy history…" />
    <p v-else-if="!rows.length" class="muted">No occupancy readings for this day.</p>
    <template v-else>
      <figure class="occupancy-history-figure">
        <div class="occupancy-history-graph" aria-hidden="true">
          <div class="occupancy-history-scale"><span>100%</span><span>50%</span><span>0%</span></div>
          <div class="occupancy-history-plot">
            <div v-for="(slot, index) in history.slots" :key="slot.start" class="occupancy-history-hour">
              <span v-if="slot.recorded !== null" class="occupancy-recorded" :style="{ height: slot.recorded + '%' }"></span>
              <span v-if="slot.recorded !== null && slot.model !== null" class="occupancy-model" :style="{ bottom: slot.model + '%' }"></span>
              <span v-if="index % 6 === 0" class="occupancy-history-tick">{{ clock.format(slot.start) }}</span>
            </div>
          </div>
        </div>
        <figcaption class="muted occupancy-history-key">
          <span>Recorded</span><span>Reconstructed model</span>
        </figcaption>
      </figure>
    </template>
    <details v-show="rows.length">
      <summary>Hourly readings and errors</summary>
      <div class="occupancy-history-table">
        <table>
          <thead><tr><th scope="col">Hour</th><th scope="col">Recorded</th><th scope="col">Model</th>
            <th v-if="showProvider" scope="col">Provider</th><th scope="col">Error</th></tr></thead>
          <tbody><tr v-for="slot in rows" :key="slot.start">
            <th scope="row">{{ time(slot.start) }}</th>
            <td :title="`${slot.samples} readings`">{{ percent(slot.recorded) }}</td>
            <td>{{ percent(slot.model) }}</td><td v-if="showProvider">{{ percent(slot.provider) }}</td>
            <td>{{ slot.error === null ? "—" : points(slot.error, true) }}</td>
          </tr></tbody>
        </table>
      </div>
    </details>
    <details class="occupancy-export">
      <summary>Export JSON</summary>
      <form class="occupancy-export-form" @submit.prevent="exportRange">
        <label>From
          <input type="date" required :min="firstDate" :max="exportTo ?? date" :value="exportFrom ?? date"
            @input="exportFrom = ($event.target as HTMLInputElement).value">
        </label>
        <label>Through
          <input type="date" required :min="exportFrom ?? date" :max="today" :value="exportTo ?? date"
            @input="exportTo = ($event.target as HTMLInputElement).value">
        </label>
        <button type="submit" :disabled="exporting">{{ exporting ? 'Preparing JSON…' : 'Download JSON' }}</button>
      </form>
      <p class="muted occupancy-method">Uses the selected forecast lead. Choose up to 366 days.</p>
      <InlineNotice v-if="exportError" tone="error">{{ exportError }}</InlineNotice>
    </details>
  </section>

  <section class="dashboard-panel dashboard-inset occupancy-history">
    <PageToolbar title="Forecast accuracy" />
    <dl v-if="overall?.model || history?.score" class="occupancy-scores">
      <template v-for="item in [{ label: 'Selected day', score: history?.score }, { label: 'Last 8 weeks', score: overall?.model }]" :key="item.label">
        <div v-if="item.score">
          <dt>{{ item.label }} · {{ item.score.hours }} {{ item.score.hours === 1 ? 'hour' : 'hours' }}</dt>
          <dd><strong>{{ points(item.score.mae) }}</strong> mean absolute error</dd>
          <dd>{{ points(item.score.bias, true) }} bias · {{ points(item.score.rmse) }} RMSE</dd>
        </div>
      </template>
    </dl>
    <p v-else class="muted">No complete hours with a model forecast are available for this lead time.</p>
    <p v-if="overall?.pairedModel && overall.provider" class="muted">
      Across {{ overall.provider.hours }} matching hours in the last 8 weeks, mean absolute error was
      {{ points(overall.pairedModel.mae) }} for the model and {{ points(overall.provider.mae) }} for the archived provider forecast.
    </p>
    <details class="muted">
      <summary>How accuracy is calculated</summary>
      <p>The current model is replayed using readings available at the selected lead time. Errors use completed hours with at least eight recorded readings. Values are in percentage points (pp). Positive bias means the model overestimated occupancy. RMSE gives larger misses more weight.</p>
    </details>
  </section>
</template>
