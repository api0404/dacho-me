<script setup lang="ts">
import WidgetCard from "../home/WidgetCard.vue";
import WidgetState from "../home/WidgetState.vue";
import WidgetMetric from "../home/WidgetMetric.vue";
import WidgetAction from "../home/WidgetAction.vue";
import ChartInspection from "../../shared/ChartInspection.vue";
import { usePageRefresh } from "../../shared/pageRefresh";
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
} from "vue";
import { ApiError, apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import "./gym-occupancy.css";
import {
  legacyOccupancyDisplay,
  occupancyLabel,
  type ForecastAccuracy,
  type OccupancyDisplay,
} from "./occupancy-model";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ standalone?: boolean }>();

type Gym = { id: number; name: string; timeZone: string };
type Point = { start: number; percentage: number };
type Forecast = {
  start: number;
  baseline: number | null;
  provider: number | null;
};
type Bar = {
  start: number;
  percentage: number | null;
  kind: "observed" | "forecast" | "live" | "missing";
  label: string;
};
type Occupancy = {
  bedtime?: string | null;
  display?: OccupancyDisplay;
  recommendation?:
    | { kind: "now" | "busy" | "bedtime" }
    | { kind: "wait" | "forecast"; start: number; percentage: number }
    | null;
  studios: Gym[];
  studio: Gym | null;
  state?: "missing" | "stale" | "valid";
  latest?: {
    percentage: number;
    sampledAt: number;
    hourStart?: number;
    hourEnd: number;
  } | null;
  observed?: Point[];
  forecasts?: Forecast[];
  accuracy?: ForecastAccuracy[];
  experimental?: {
    version: string;
    estimatedPeople: number | null;
    plausibleRange: { low: number; high: number } | null;
    observations: number;
    visits: number;
    evaluation: {
      model: { count: number; mae: number; bias: number } | null;
      provider: { count: number; mae: number; bias: number } | null;
    };
  } | null;
};

const hour = 3_600_000;
const data = ref<Occupancy>();
const display = computed(() => data.value?.display ?? legacyOccupancyDisplay);
const formatOccupancy = (value: number, kind: "live" | "aggregate" = "live") =>
  occupancyLabel(value, display.value, kind);
const error = ref("");
const saving = ref(false);
const clock = ref(Date.now());
const timeZone = computed(() => data.value?.studio?.timeZone);
const timeFormatter = computed(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone.value,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
);
const dayFormatter = computed(
  () => new Intl.DateTimeFormat("en-CA", { timeZone: timeZone.value }),
);
const localTime = (time: number) => timeFormatter.value.format(time);
const latest = computed(() => data.value?.latest);
const live = computed(() => {
  const sample = latest.value;
  return sample && data.value?.state === "valid" && sample.hourEnd > clock.value
    ? {
        start: sample.hourStart ?? sample.hourEnd - hour,
        percentage: sample.percentage,
      }
    : null;
});
const experimental = computed(() =>
  live.value ? (data.value?.experimental ?? null) : null,
);
const level = computed(() => {
  const percentage = live.value?.percentage;
  if (percentage === undefined) return null;
  if (percentage < 40) return "low";
  if (percentage < 70) return "moderate";
  return "high";
});
const levelLabels = {
  low: "Low occupancy",
  moderate: "Moderate occupancy",
  high: "High occupancy",
};
const freshness = computed(() => {
  if (!latest.value) return "";
  const minutes = Math.max(
    0,
    Math.floor((clock.value - latest.value.sampledAt) / 60_000),
  );
  if (!minutes) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  return `Last reading at ${localTime(latest.value.sampledAt)}`;
});
const predictions = computed(() =>
  (data.value?.forecasts ?? [])
    .flatMap((slot) => {
      const percentage = slot.baseline ?? slot.provider;
      return percentage === null
        ? []
        : [{ start: slot.start, percentage, label: "Forecast" }];
    })
    .sort((a, b) => a.start - b.start),
);

const bars = computed(() => {
  const slots = new Map<number, Bar>();
  for (const point of predictions.value)
    slots.set(point.start, { ...point, kind: "forecast" });
  for (const point of data.value?.observed ?? [])
    slots.set(point.start, { ...point, kind: "observed", label: "Observed" });
  if (live.value)
    slots.set(live.value.start, { ...live.value, kind: "live", label: "Live" });
  const anchor =
    live.value?.start ??
    predictions.value[0]?.start ??
    data.value?.observed?.at(-1)?.start;
  if (anchor === undefined) return [];

  const date = dayFormatter.value.format(anchor);
  let first = anchor;
  while (dayFormatter.value.format(first - hour) === date) first -= hour;
  for (
    let start = first;
    dayFormatter.value.format(start) === date;
    start += hour
  ) {
    if (!slots.has(start) && localTime(start).endsWith(":00"))
      slots.set(start, {
        start,
        percentage: null,
        kind: "missing",
        label: "No data",
      });
  }
  const day = [...slots.values()]
    .filter((bar) => dayFormatter.value.format(bar.start) === date)
    .sort((a, b) => a.start - b.start);
  const firstReading = day.findIndex((bar) => bar.percentage !== null);
  if (firstReading < 0) return [];
  let lastReading = day.length - 1;
  while (day[lastReading]?.percentage === null) lastReading--;
  // Keep gaps between readings and give short series six hours of context.
  const start = Math.min(firstReading, Math.max(0, lastReading - 5));
  const end = Math.max(lastReading, Math.min(day.length - 1, start + 5));
  return day.slice(start, end + 1);
});

const upcoming = computed(() =>
  predictions.value.filter((slot) => slot.start > clock.value),
);
const trend = computed(() => {
  const sample = live.value;
  const next = upcoming.value[0];
  if (!sample || !next || next.start !== sample.start + hour) return "";
  const step = next.percentage - sample.percentage;
  if (Math.abs(step) < 4) return "";
  const direction = Math.sign(step);
  let last = next;
  for (const slot of upcoming.value.slice(1)) {
    if (
      slot.start !== last.start + hour ||
      (slot.percentage - last.percentage) * direction <= 0
    )
      break;
    last = slot;
  }
  return `Expected to ${direction > 0 ? "increase" : "decrease"} until ${localTime(last.start)}`;
});
const gymAdvice = computed(() => {
  const advice = data.value?.recommendation;
  if (!advice || error.value) return "";
  switch (advice.kind) {
    case "now":
      return live.value ? "Go now" : "";
    case "busy":
      return live.value
        ? "No meaningfully quieter slot in the next 3 hours"
        : "";
    case "bedtime":
      return `Too close to bedtime · ${data.value?.bedtime}`;
    case "wait":
    case "forecast": {
      if (
        advice.start <= clock.value ||
        (advice.kind === "wait" && !live.value)
      )
        return "";
      const tomorrow =
        dayFormatter.value.format(advice.start) !==
        dayFormatter.value.format(clock.value);
      return `${advice.kind === "wait" ? "Quieter at" : "Quiet forecast at"} ${localTime(advice.start)}${tomorrow ? " tomorrow" : ""} · ~${formatOccupancy(advice.percentage)}`;
    }
  }
});

function showTick(index: number) {
  const last = bars.value.length - 1;
  const stride = Math.max(2, Math.ceil(last / 4));
  return (
    index === 0 || index === last || (index < last - 1 && index % stride === 0)
  );
}
function barLabel(bar: Bar) {
  return `${localTime(bar.start)} · ${bar.label}${bar.percentage === null ? "" : ` ${formatOccupancy(bar.percentage)}`}`;
}

const chartPoints = computed(() =>
  bars.value.map((bar, index) => ({
    x: (index + 0.5) / bars.value.length,
    y: bar.percentage === null ? undefined : 1 - bar.percentage / 100,
    label: localTime(bar.start),
    values: [
      bar.percentage === null
        ? "No data"
        : bar.label +
          " · " +
          formatOccupancy(
            bar.percentage,
            bar.kind === "live" ? "live" : "aggregate",
          ),
    ],
  })),
);

async function load() {
  clock.value = Date.now();
  if (saving.value) return;
  try {
    const studioId = props.standalone ? data.value?.studio?.id : undefined;
    let result = studioId
      ? await loadStudio(studioId)
      : await apiJson<Occupancy>("/training/occupancy");
    if (props.standalone && !result.studio && result.studios.length) {
      result = await loadStudio(result.studios[0].id);
    }
    if (!saving.value && (!studioId || data.value?.studio?.id === studioId))
      data.value = result;
    error.value = "";
  } catch (cause) {
    if (
      props.standalone &&
      cause instanceof ApiError &&
      [401, 403, 404].includes(cause.status)
    )
      data.value = undefined;
    if (data.value?.studio || props.standalone) {
      error.value = "Could not refresh gym occupancy.";
      if (data.value?.state === "valid") data.value.state = "stale";
    }
  }
}

function loadStudio(studioId: number) {
  return apiJson<Occupancy>(`/training/occupancy?studioId=${studioId}`, {
    cache: "no-store",
  });
}

async function changeGym(event: Event) {
  saving.value = true;
  try {
    const value = (event.target as HTMLSelectElement).value;
    const studioId = value === "" ? null : Number(value);
    data.value =
      props.standalone && studioId !== null
        ? await loadStudio(studioId)
        : await apiJson<Occupancy>("/training/occupancy/preference", {
            method: "PUT",
            body: JSON.stringify({ studioId }),
          });
    clock.value = Date.now();
    error.value = "";
  } catch {
    error.value = props.standalone
      ? "Could not load the selected gym."
      : "Could not save your preferred gym.";
  } finally {
    saving.value = false;
  }
}

usePageRefresh(load);
let timer: ReturnType<typeof setInterval> | undefined;
function startPolling() {
  if (timer !== undefined) return;
  void load();
  timer = setInterval(() => {
    void load();
  }, 60_000);
}
function stopPolling() {
  clearInterval(timer);
  timer = undefined;
}
onMounted(startPolling);
onActivated(startPolling);
onDeactivated(stopPolling);
onUnmounted(stopPolling);
</script>

<template>
  <WidgetCard
    tag="section"
    :title="standalone ? 'Live occupancy' : 'Gym Occupancy'"
    :icon="standalone ? undefined : 'gymOccupancy'"
    heading-id="gym-occupancy-heading"
    :heading-level="standalone ? 2 : 3"
    v-if="data?.studios.length"
    v-bind="$attrs"
    class="gym-occupancy"
    :class="{
      'dashboard-panel dashboard-inset gym-occupancy-standalone': standalone,
    }"
    aria-labelledby="gym-occupancy-heading"
    :data-level="level"
    :refresh-error="!standalone && error ? error : undefined"
    @retry="load"
  >
    <template #controls>
      <label class="gym-occupancy-picker">
        <span class="visually-hidden">{{
          standalone ? "Gym" : "Preferred gym"
        }}</span>
        <select
          :value="data.studio?.id ?? ''"
          :disabled="saving"
          @change="changeGym"
        >
          <option v-if="!standalone" value="">
            {{ data.studio ? "Hide occupancy" : "Choose a gym" }}
          </option>
          <option v-for="gym in data.studios" :key="gym.id" :value="gym.id">
            {{ gym.name }}
          </option>
        </select>
      </label>
    </template>

    <div
      v-if="data.studio"
      class="gym-occupancy-summary"
      :class="{ 'has-chart': bars.length }"
    >
      <div class="gym-occupancy-stat">
        <template v-if="live && level">
          <div class="gym-occupancy-reading">
            <WidgetMetric
              :value="formatOccupancy(live.percentage)"
              :title="
                display.unit === 'people'
                  ? 'Estimated from provider occupancy'
                  : 'Provider occupancy'
              "
            />
            <span class="home-note">{{ levelLabels[level] }}</span>
            <span v-if="display.unit === 'people'" class="gym-occupancy-source"
              >Provider estimate</span
            >
          </div>
        </template>
        <p
          v-else-if="
            latest && (data.state === 'stale' || data.state === 'valid')
          "
          class="home-note gym-occupancy-status"
        >
          Live data is stale. Last reading
          {{ formatOccupancy(latest.percentage) }}.
        </p>
        <p v-else class="home-note gym-occupancy-status">
          No current occupancy reading.
        </p>
        <p
          v-if="experimental && experimental.estimatedPeople !== null"
          class="gym-occupancy-estimate"
        >
          <strong
            >~{{ Math.round(experimental.estimatedPeople) }}
            {{
              Math.round(experimental.estimatedPeople) === 1
                ? "person"
                : "people"
            }}</strong
          >
          <span>Model estimate</span>
        </p>
        <div
          v-if="latest || (standalone && trend)"
          class="gym-occupancy-details"
        >
          <p v-if="standalone && trend" class="home-note">{{ trend }}</p>
          <time
            v-if="latest"
            class="home-note gym-occupancy-freshness"
            :datetime="new Date(latest.sampledAt).toISOString()"
            :title="`Observed at ${localTime(latest.sampledAt)}`"
          >
            {{ freshness }}
          </time>
        </div>
      </div>

      <figure v-if="bars.length" class="gym-occupancy-chart">
        <ChartInspection
          :points="chartPoints"
          label="Today's occupancy by hour"
          plot-selector=".gym-occupancy-bars"
          class="gym-occupancy-inspection"
        >
          <ul class="gym-occupancy-bars" aria-label="Today's occupancy by hour">
            <li
              v-for="(bar, index) in bars"
              :key="bar.start"
              :class="bar.kind"
              :data-chart-position="index"
              :aria-label="barLabel(bar)"
            >
              <span
                v-if="bar.percentage !== null"
                class="gym-occupancy-meter"
                :style="{ height: `${bar.percentage}%` }"
              ></span>
              <span
                v-if="showTick(index)"
                class="gym-occupancy-tick"
                aria-hidden="true"
                >{{ localTime(bar.start) }}</span
              >
            </li>
          </ul>
        </ChartInspection>
        <figcaption class="gym-occupancy-legend">
          <span class="observed-key">Observed</span
          ><span class="forecast-key">Forecast</span>
        </figcaption>
      </figure>
    </div>

    <template v-if="data.studio" #footer>
      <p v-if="gymAdvice" class="home-note">
        <strong>{{ gymAdvice }}</strong>
      </p>
      <WidgetAction
        v-if="standalone"
        href="/more?settings=preferences#bedtime"
        icon="calendar"
        >Bedtime</WidgetAction
      >
      <WidgetAction v-else href="/training#occupancy">Details</WidgetAction>
    </template>
    <details
      v-if="standalone && experimental && experimental.estimatedPeople !== null"
      class="gym-occupancy-model"
    >
      <summary>Experimental model</summary>
      <dl>
        <div v-if="experimental.plausibleRange">
          <dt>Plausible range</dt>
          <dd>
            {{ experimental.plausibleRange.low }}–{{
              experimental.plausibleRange.high
            }}
            people
          </dd>
        </div>
        <div>
          <dt>Training data</dt>
          <dd>
            {{ experimental.observations }} observations ·
            {{ experimental.visits }} visits
          </dd>
        </div>
        <div
          v-if="
            experimental.evaluation.model && experimental.evaluation.provider
          "
        >
          <dt>Replay MAE</dt>
          <dd>
            {{ experimental.evaluation.model.mae.toFixed(1) }} people · provider
            {{ experimental.evaluation.provider.mae.toFixed(1) }}
          </dd>
        </div>
      </dl>
      <p class="home-note">
        Experimental headcount estimate, not a measured count. The chart and
        recommendation use provider-scale occupancy.
      </p>
    </details>
    <p
      v-if="standalone && error"
      role="status"
      class="home-note gym-occupancy-status"
    >
      {{ error }}
    </p>
  </WidgetCard>
  <WidgetCard
    v-else-if="!standalone && error"
    tag="section"
    title="Gym Occupancy"
    icon="gymOccupancy"
    v-bind="$attrs"
    aria-label="Gym Occupancy"
  >
    <WidgetState
      title="Unable to refresh gym occupancy"
      :description="error"
      icon="warning"
      action="Retry"
      @action="load"
    />
  </WidgetCard>
  <slot
    v-if="standalone && data?.studio"
    :studio="data.studio"
    :accuracy="data.accuracy ?? []"
    :display="display"
  />
  <template v-else-if="standalone && !data?.studios.length">
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="load">Retry</button></InlineNotice
    >
    <p v-else-if="data" class="muted">
      No gyms with occupancy tracking are available to your account.
    </p>
    <LoadingSkeleton
      v-else
      layout="cards"
      :count="1"
      label="Loading gym occupancy…"
    />
  </template>
</template>
