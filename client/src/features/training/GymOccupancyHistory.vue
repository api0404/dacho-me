<script setup lang="ts">
import { formatDuration } from "../../shared/format";
import "./gym-occupancy-history.css";
import ChartInspection from "../../shared/ChartInspection.vue";
import DatePicker from "../../shared/DatePicker.vue";
import DateRangePicker from "../../shared/DateRangePicker.vue";
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { downloadJson } from "../../shared/downloadJson";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import {
  legacyOccupancyDisplay,
  occupancyLabel,
  type ForecastAccuracy,
  type ForecastScore,
  type OccupancyHistory,
  type OccupancyDisplay,
} from "./occupancy-model";

const props = defineProps<{
  studio: { id: number; name: string; timeZone: string };
  accuracy: ForecastAccuracy[];
  display?: OccupancyDisplay;
}>();
const timeZone = props.studio.timeZone;
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  dateStyle: "short",
});
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const clockWithZone = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "shortOffset",
});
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
const overall = computed(() =>
  props.accuracy.find((score) => score.leadMinutes === lead.value),
);
const rows = computed(
  () => history.value?.slots.filter((slot) => slot.recorded !== null) ?? [],
);
const source = ref<"reconstructed" | "archived">("reconstructed");
const sampleCount = computed(() =>
  rows.value.reduce((sum, slot) => sum + slot.samples, 0),
);
const average = computed(() =>
  sampleCount.value
    ? rows.value.reduce(
        (sum, slot) => sum + (slot.recorded ?? 0) * slot.samples,
        0,
      ) / sampleCount.value
    : null,
);
const peak = computed(() =>
  rows.value.reduce<(typeof rows.value)[number] | undefined>(
    (best, slot) => (!best || slot.recorded! > best.recorded! ? slot : best),
    undefined,
  ),
);
const quiet = computed(() =>
  rows.value.reduce<(typeof rows.value)[number] | undefined>(
    (best, slot) => (!best || slot.recorded! < best.recorded! ? slot : best),
    undefined,
  ),
);
const quietSlots = computed(() =>
  rows.value.filter((slot) => slot.recorded === quiet.value?.recorded),
);
const quietLabel = computed(() => {
  const slots = quietSlots.value;
  if (!slots.length) return "—";
  if (slots.length === 1) return time(slots[0].start);
  const consecutive = slots.every(
    (slot, i) => !i || slot.start - slots[i - 1].start === 3_600_000,
  );
  return consecutive
    ? time(slots[0].start) + "–" + time(slots.at(-1)!.start + 3_600_000)
    : slots.length + " hours tied";
});
const archives = computed(
  () =>
    new Map(
      (history.value?.archivedForecasts ?? []).map((row) => [
        row.targetStart,
        row,
      ]),
    ),
);
const comparisonRows = computed(() =>
  rows.value.map((slot) => {
    const snapshot = archives.value.get(slot.start);
    return {
      ...slot,
      model:
        source.value === "archived"
          ? (snapshot?.percentage ?? null)
          : slot.model,
      error:
        source.value === "archived" ? (snapshot?.error ?? null) : slot.error,
      version:
        source.value === "archived" ? (snapshot?.modelVersion ?? null) : null,
    };
  }),
);
const comparisonSlots = computed(() => {
  let last = -1;
  history.value?.slots.forEach((slot, index) => {
    if (slot.recorded !== null) last = index;
  });
  const byStart = new Map(
    comparisonRows.value.map((slot) => [slot.start, slot]),
  );
  return (history.value?.slots ?? []).slice(0, last + 1).map((slot) => ({
    ...slot,
    model: byStart.get(slot.start)?.model ?? null,
    provider: slot.recorded === null ? null : slot.provider,
  }));
});
const recordedChartPoints = computed(() =>
  (history.value?.slots ?? []).map((slot, index, slots) => ({
    x: (index + 0.5) / slots.length,
    y: slot.recorded === null ? undefined : 1 - slot.recorded / 100,
    label: time(slot.start),
    values: [
      slot.recorded === null
        ? "No data"
        : "Recorded · " + percent(slot.recorded),
      slot.samples + " readings",
    ],
  })),
);
const comparisonChartPoints = computed(() =>
  comparisonSlots.value.map((slot, index, slots) => ({
    x: (index + 0.5) / slots.length,
    y: slot.recorded === null ? undefined : 1 - slot.recorded / 100,
    label: time(slot.start),
    values: [
      "Actual · " + percent(slot.recorded),
      "dacho.me · " + percent(slot.model),
      "MySports · " + percent(slot.provider),
    ],
  })),
);
const showProvider = computed(() =>
  comparisonRows.value.some((slot) => slot.provider !== null),
);
function scoreErrors(errors: number[]): ForecastScore | null {
  if (!errors.length) return null;
  const mean = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    hours: errors.length,
    mae: mean(errors.map(Math.abs)),
    bias: mean(errors),
    rmse: Math.sqrt(mean(errors.map((error) => error ** 2))),
  };
}
const dailyScore = computed(() =>
  scoreErrors(
    comparisonRows.value.flatMap((slot) =>
      slot.error === null ? [] : [slot.error],
    ),
  ),
);
const dailyPaired = computed(() =>
  comparisonRows.value.filter(
    (slot) =>
      slot.error !== null && slot.provider !== null && slot.recorded !== null,
  ),
);
const pairedModel = computed(() =>
  source.value === "reconstructed"
    ? overall.value?.pairedModel
    : scoreErrors(dailyPaired.value.map((slot) => slot.error!)),
);
const providerScore = computed(() =>
  source.value === "reconstructed"
    ? overall.value?.provider
    : scoreErrors(
        dailyPaired.value.map((slot) => slot.provider! - slot.recorded!),
      ),
);
const mainScore = computed(
  () =>
    pairedModel.value ??
    (source.value === "reconstructed"
      ? overall.value?.model
      : dailyScore.value),
);
const comparisonScope = computed(() =>
  source.value === "archived"
    ? "Selected day"
    : "Available data · up to 8 weeks",
);
const improvement = computed(() => {
  const own = pairedModel.value,
    provider = providerScore.value;
  return own && provider && provider.mae > 0
    ? (1 - own.mae / provider.mae) * 100
    : null;
});
function lineSegments(key: "model" | "provider") {
  const segments: string[][] = [];
  let active: string[] = [];
  comparisonSlots.value.forEach((slot, index) => {
    const value = slot[key];
    if (value === null) {
      if (active.length) segments.push(active);
      active = [];
    } else active.push(`${index * 100 + 50},${100 - value}`);
  });
  if (active.length) segments.push(active);
  return segments;
}
const comparisonDate = computed(() =>
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(Date.parse(date.value)),
);
const duplicateHours = computed(() => {
  const hours =
    history.value?.slots.map((slot) => clock.format(slot.start)) ?? [];
  return new Set(hours.filter((hour, index) => hours.indexOf(hour) < index));
});
function time(start: number) {
  const label = clock.format(start);
  return duplicateHours.value.has(label) ? clockWithZone.format(start) : label;
}
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const display = computed(() => props.display ?? legacyOccupancyDisplay);
const percent = (value: number | null) => occupancyLabel(value, display.value);
const axisLabel = (value: number) =>
  occupancyLabel(value, display.value, "axis");
const points = (value: number, withSign = false) => {
  const people = display.value.unit === "people";
  return (
    (withSign ? signed : oneDecimal).format(
      people ? (value * display.value.capacity) / 100 : value,
    ) + (people ? " people" : " pp")
  );
};

function chooseDate(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.value && input.validity.valid) date.value = input.value;
  else input.value = date.value;
}

function moveDay(step: number) {
  const target = new Date(Date.parse(date.value) + step * 86_400_000)
    .toISOString()
    .slice(0, 10);
  if (target <= today.value && (!firstDate.value || target >= firstDate.value))
    date.value = target;
}

async function exportRange() {
  const from = exportFrom.value ?? date.value;
  const to = exportTo.value ?? date.value;
  const query = new URLSearchParams({
    studioId: String(props.studio.id),
    from,
    to,
  });
  exporting.value = true;
  exportError.value = "";
  try {
    const data = await apiJson<unknown>("/training/occupancy/export?" + query, {
      cache: "no-store",
    });
    downloadJson(data, `dacho-occupancy-${from}-to-${to}.json`);
  } catch (cause) {
    exportError.value =
      cause instanceof Error
        ? cause.message
        : "Could not export occupancy history.";
  } finally {
    exporting.value = false;
  }
}

watch(
  [date, lead, revision],
  async ([day, minutes], _, onCleanup) => {
    history.value = undefined;
    failed.value = false;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const query = new URLSearchParams({
      studioId: String(props.studio.id),
      date: day,
      lead: String(minutes),
    });
    try {
      const result = await apiJson<OccupancyHistory>(
        "/training/occupancy/history?" + query,
        {
          cache: "no-store",
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      history.value = result;
      today.value = result.today;
      firstDate.value = result.firstDate ?? undefined;
    } catch {
      if (!controller.signal.aborted) failed.value = true;
    }
  },
  { immediate: true },
);
</script>

<template>
  <section class="dashboard-panel dashboard-inset occupancy-history">
    <PageToolbar title="Occupancy history">
      <div class="occupancy-day-controls">
        <button
          type="button"
          aria-label="Previous day"
          :disabled="!!firstDate && date <= firstDate"
          @click="moveDay(-1)"
        >
          <AppIcon name="back" :size="18" />
        </button>
        <DatePicker
          aria-label="History date"
          :model-value="date"
          :min="firstDate"
          :max="today"
          @change="chooseDate"
        />
        <button
          type="button"
          aria-label="Next day"
          :disabled="date >= today"
          @click="moveDay(1)"
        >
          <AppIcon name="right" :size="18" />
        </button>
      </div>
    </PageToolbar>
    <InlineNotice v-if="failed" tone="error">
      Could not load occupancy history.
      <button type="button" @click="revision++">Retry</button>
    </InlineNotice>
    <LoadingSkeleton
      v-else-if="!history"
      layout="chart"
      label="Loading occupancy history…"
    />
    <p v-else-if="!rows.length" class="muted">
      No occupancy readings for this day.
    </p>
    <template v-else>
      <dl class="occupancy-kpis">
        <div>
          <dt>Average</dt>
          <dd>
            <strong>{{ percent(average) }}</strong>
          </dd>
        </div>
        <div>
          <dt>Peak hour</dt>
          <dd>
            <strong>{{ peak ? time(peak.start) : "—" }}</strong>
          </dd>
          <dd>{{ percent(peak?.recorded ?? null) }}</dd>
        </div>
        <div>
          <dt>
            {{ quietSlots.length > 1 ? "Quietest hours" : "Quietest hour" }}
          </dt>
          <dd>
            <strong>{{ quietLabel }}</strong>
          </dd>
          <dd>{{ percent(quiet?.recorded ?? null) }}</dd>
        </div>
      </dl>
      <figure class="occupancy-history-figure">
        <div class="occupancy-history-graph">
          <div class="occupancy-history-scale" aria-hidden="true">
            <span v-for="tick in [100, 75, 50, 25, 0]" :key="tick">{{
              axisLabel(tick)
            }}</span>
          </div>
          <ChartInspection
            class="occupancy-history-plot"
            :points="recordedChartPoints"
            label="Recorded occupancy by hour"
          >
            <div
              v-for="(slot, index) in history.slots"
              :key="slot.start"
              class="occupancy-history-hour"
              :data-chart-position="index"
            >
              <span
                v-if="slot.recorded !== null"
                class="occupancy-recorded"
                :style="{ height: slot.recorded + '%' }"
              ></span>
              <span
                v-if="index % 6 === 0 || index === history.slots.length - 1"
                class="occupancy-history-tick"
                >{{ clock.format(slot.start) }}</span
              >
            </div>
          </ChartInspection>
        </div>
        <figcaption class="muted occupancy-history-caption">
          <span
            >{{
              display.unit === "people"
                ? "Estimated people"
                : "Recorded occupancy"
            }}
            · Hourly averages</span
          ><span>{{ sampleCount }} readings</span>
        </figcaption>
      </figure>
    </template>
    <div class="occupancy-card-footer">
      <details v-show="rows.length">
        <summary>Detailed readings</summary>
        <div class="occupancy-history-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Hour</th>
                <th scope="col">Recorded</th>
                <th scope="col">Readings</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="slot in rows" :key="slot.start">
                <th scope="row">{{ time(slot.start) }}</th>
                <td>{{ percent(slot.recorded) }}</td>
                <td>{{ slot.samples }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
      <details class="occupancy-export">
        <summary>Export JSON</summary>
        <form class="occupancy-export-form" @submit.prevent="exportRange">
          <DateRangePicker
            :from="exportFrom ?? date"
            :to="exportTo ?? date"
            :min="firstDate"
            :max="today"
            from-aria-label="From"
            to-aria-label="Through"
            required
            @update:from="exportFrom = $event"
            @update:to="exportTo = $event"
          />
          <button type="submit" :disabled="exporting">
            {{ exporting ? "Preparing JSON…" : "Download JSON" }}
          </button>
        </form>
        <p class="muted occupancy-method">
          Both forecast leads. Up to 366 days; raw readings and forecast
          snapshots for up to 31 days.
        </p>
        <InlineNotice v-if="exportError" tone="error">{{
          exportError
        }}</InlineNotice>
      </details>
    </div>
  </section>

  <section
    class="dashboard-panel dashboard-inset occupancy-history occupancy-performance"
  >
    <PageToolbar title="Forecast performance"
      ><span class="muted occupancy-method">{{
        comparisonScope
      }}</span></PageToolbar
    >
    <dl class="occupancy-kpis occupancy-performance-kpis">
      <div>
        <dt>dacho.me · MAE</dt>
        <dd>
          <strong
            :class="{
              'occupancy-better':
                pairedModel &&
                providerScore &&
                pairedModel.mae < providerScore.mae,
            }"
            >{{ mainScore ? points(mainScore.mae) : "—" }}</strong
          >
        </dd>
      </div>
      <div>
        <dt>MySports · MAE</dt>
        <dd>
          <strong>{{ providerScore ? points(providerScore.mae) : "—" }}</strong>
        </dd>
      </div>
    </dl>
    <p v-if="pairedModel && providerScore" class="muted occupancy-method">
      {{ pairedModel.hours }} comparable hours<span v-if="improvement !== null">
        · {{ oneDecimal.format(Math.abs(improvement)) }}%
        {{ improvement >= 0 ? "lower" : "higher" }} error for dacho.me</span
      >
      · {{ formatDuration(lead * 60) }} lead
    </p>
    <p v-else class="muted occupancy-method">
      {{
        mainScore
          ? mainScore.hours +
            " evaluated hours · No matched provider comparison"
          : "Not enough completed hours for this selection."
      }}
    </p>
    <div class="occupancy-comparison">
      <div class="occupancy-comparison-heading">
        <h3>Forecast comparison</h3>
        <span class="muted">{{ comparisonDate }}</span>
      </div>
      <div class="occupancy-comparison-controls">
        <div>
          <p class="muted occupancy-method">
            How far in advance was the prediction made?
          </p>
          <div
            class="occupancy-segments"
            role="group"
            aria-label="Forecast lead"
          >
            <button
              type="button"
              :aria-pressed="lead === 55"
              @click="lead = 55"
            >
              55m
            </button>
            <button
              type="button"
              :aria-pressed="lead === 175"
              @click="lead = 175"
            >
              2h 55m
            </button>
          </div>
        </div>
        <div>
          <p class="muted occupancy-method">Forecast source</p>
          <div
            class="occupancy-segments"
            role="group"
            aria-label="Forecast source"
          >
            <button
              type="button"
              :aria-pressed="source === 'reconstructed'"
              @click="source = 'reconstructed'"
            >
              Reconstructed
            </button>
            <button
              type="button"
              :aria-pressed="source === 'archived'"
              @click="source = 'archived'"
            >
              Archived
            </button>
          </div>
        </div>
      </div>
      <p
        v-if="source === 'archived' && history && !archives.size"
        class="muted occupancy-method"
      >
        No original dacho.me forecasts saved for this day and lead yet.
      </p>
      <LoadingSkeleton
        v-if="!history && !failed"
        layout="chart"
        label="Loading forecast comparison…"
      />
      <p v-else-if="!comparisonSlots.length" class="muted">
        No comparison readings available.
      </p>
      <figure
        v-else
        class="occupancy-history-figure occupancy-comparison-figure"
      >
        <div class="occupancy-history-graph">
          <div class="occupancy-history-scale" aria-hidden="true">
            <span v-for="tick in [100, 75, 50, 25, 0]" :key="tick">{{
              axisLabel(tick)
            }}</span>
          </div>
          <ChartInspection
            class="occupancy-history-plot occupancy-comparison-plot"
            :points="comparisonChartPoints"
            label="Forecast comparison by hour"
          >
            <div
              v-for="(slot, index) in comparisonSlots"
              :key="slot.start"
              class="occupancy-history-hour"
              :data-chart-position="index"
            >
              <span
                v-if="slot.recorded !== null"
                class="occupancy-recorded"
                :style="{ height: slot.recorded + '%' }"
              ></span>
              <span
                v-if="
                  index === 0 ||
                  (index % (comparisonSlots.length > 12 ? 6 : 2) === 0 &&
                    index < comparisonSlots.length - 1) ||
                  index === comparisonSlots.length - 1
                "
                class="occupancy-history-tick"
                >{{ clock.format(slot.start) }}</span
              >
            </div>
            <svg
              class="occupancy-forecast-lines"
              :viewBox="'0 0 ' + comparisonSlots.length * 100 + ' 100'"
              preserveAspectRatio="none"
            >
              <g
                v-for="key in ['model', 'provider'] as const"
                :key="key"
                :class="'occupancy-line-' + key"
              >
                <template
                  v-for="(segment, index) in lineSegments(key)"
                  :key="index"
                >
                  <polyline
                    v-if="segment.length > 1"
                    :points="segment.join(' ')"
                    vector-effect="non-scaling-stroke"
                  />
                  <line
                    v-else
                    :x1="Number(segment[0].split(',')[0]) - 5"
                    :x2="Number(segment[0].split(',')[0]) + 5"
                    :y1="Number(segment[0].split(',')[1])"
                    :y2="Number(segment[0].split(',')[1])"
                    vector-effect="non-scaling-stroke"
                  />
                </template>
              </g>
            </svg>
          </ChartInspection>
        </div>
        <figcaption class="muted occupancy-history-key">
          <span class="occupancy-key-actual">Actual</span
          ><span class="occupancy-key-own">dacho.me</span>
          <span v-if="showProvider" class="occupancy-key-provider"
            >MySports</span
          >
        </figcaption>
      </figure>
    </div>
    <details class="occupancy-advanced">
      <summary>Advanced model statistics</summary>
      <dl v-if="dailyScore" class="occupancy-scores">
        <div>
          <dt>Selected day · {{ dailyScore.hours }} hours</dt>
          <dd>
            <strong>{{ points(dailyScore.mae) }}</strong> mean absolute error
          </dd>
          <dd>
            {{ points(dailyScore.bias, true) }} bias ·
            {{ points(dailyScore.rmse) }} RMSE
          </dd>
        </div>
        <div v-if="source === 'reconstructed' && overall?.model">
          <dt>Up to 8 weeks · {{ overall.model.hours }} hours</dt>
          <dd>
            <strong>{{ points(overall.model.mae) }}</strong> mean absolute error
          </dd>
          <dd>
            {{ points(overall.model.bias, true) }} bias ·
            {{ points(overall.model.rmse) }} RMSE
          </dd>
        </div>
        <div
          v-for="item in source === 'archived'
            ? (history?.archivedScores ?? [])
            : []"
          :key="item.modelVersion"
        >
          <template v-if="item.score"
            ><dt>
              Model v{{ item.modelVersion }} · {{ item.score.hours }} hours
            </dt>
            <dd>{{ points(item.score.mae) }} MAE</dd>
            <dd>
              {{ points(item.score.bias, true) }} bias ·
              {{ points(item.score.rmse) }} RMSE
            </dd></template
          >
        </div>
      </dl>
      <div v-if="comparisonRows.length" class="occupancy-history-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Hour</th>
              <th scope="col">Actual</th>
              <th scope="col">dacho.me</th>
              <th v-if="showProvider" scope="col">MySports</th>
              <th scope="col">Error</th>
              <th v-if="source === 'archived'" scope="col">Version</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="slot in comparisonRows" :key="slot.start">
              <th scope="row">{{ time(slot.start) }}</th>
              <td>{{ percent(slot.recorded) }}</td>
              <td>{{ percent(slot.model) }}</td>
              <td v-if="showProvider">{{ percent(slot.provider) }}</td>
              <td>
                {{ slot.error === null ? "—" : points(slot.error, true) }}
              </td>
              <td v-if="source === 'archived'">{{ slot.version ?? "—" }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted occupancy-method">
        Reconstructed forecasts replay the current algorithm using information
        available at the time. Archived forecasts are original saved
        predictions. Errors use completed hours with at least eight readings.
        <template v-if="display.unit === 'people'">
          Person estimates and errors are scaled from percentages using the
          configured reference capacity. At the 5% floor, the actual count is
          unknown.</template
        >
        Lower MAE is better; positive bias means overestimation. RMSE gives
        larger misses more weight. Times in {{ timeZone.replaceAll("_", " ") }}.
      </p>
    </details>
  </section>
</template>
