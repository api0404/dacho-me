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
import { navigate } from "../../shared/navigation";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import "./gym-occupancy.css";
import {
  countedOccupancy,
  legacyOccupancyDisplay,
  occupancyLabel,
  peopleCount,
  peopleLabel,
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
    peopleScale?: number;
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
/* Home shows one number: the people estimated from the person's headcounts.
   Without any headcount it is the provider's figure in the chosen unit. */
const counted = computed(() =>
  props.standalone
    ? undefined
    : countedOccupancy(data.value?.experimental, display.value.capacity),
);
const livePeople = computed(() =>
  live.value ? counted.value?.now(live.value.percentage) : undefined,
);
/** How full the gym is, on the scale of the number that is shown. */
const fill = (percentage: number, isLive = false) => {
  const scale = counted.value;
  return scale
    ? scale.fill(isLive ? scale.now(percentage) : scale.people(percentage))
    : percentage;
};
const level = computed(() => {
  if (!live.value) return null;
  const percentage = fill(live.value.percentage, true);
  if (percentage < 40) return "low";
  if (percentage < 70) return "moderate";
  return "high";
});
const levelLabels = { low: "Low", moderate: "Moderate", high: "High" };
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
  const shown = day.slice(start, end + 1);
  return props.standalone ? shown : withoutEmptyEnds(shown);
});
/** Home leaves out the empty hours a gym without closing time has at night. */
function withoutEmptyEnds(day: Bar[]) {
  const matters = (bar: Bar) =>
    bar.kind === "live" ||
    bar.start === quieterStart.value ||
    (bar.percentage !== null &&
      (counted.value?.people(bar.percentage) ?? bar.percentage / 10) >= 0.5);
  const first = day.findIndex(matters);
  if (first < 0) return day;
  let last = day.length - 1;
  while (!matters(day[last])) last--;
  const start = Math.min(first, Math.max(0, last - 5));
  return day.slice(start, Math.max(last, start + 5) + 1);
}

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
const quieterStart = computed(() => {
  const advice = data.value?.recommendation;
  if (
    error.value ||
    (advice?.kind !== "wait" && advice?.kind !== "forecast") ||
    advice.start <= clock.value ||
    (advice.kind === "wait" && !live.value)
  )
    return undefined;
  // The estimate can already be below the forecast the advice compares with.
  if (
    livePeople.value !== undefined &&
    counted.value!.people(advice.percentage) >= livePeople.value
  )
    return undefined;
  return advice.start;
});
const gymAdvice = computed(() => {
  const advice = data.value?.recommendation;
  if (!advice || error.value) return "";
  switch (advice.kind) {
    case "now":
      return live.value ? "Go now" : "";
    case "busy":
      return !live.value
        ? ""
        : props.standalone
          ? "No meaningfully quieter slot in the next 3 hours"
          : "Not quieter in the next 3 hours";
    case "bedtime":
      return `Too close to bedtime · ${data.value?.bedtime}`;
    case "wait":
    case "forecast": {
      if (quieterStart.value === undefined) return "";
      const tomorrow =
        dayFormatter.value.format(advice.start) !==
        dayFormatter.value.format(clock.value);
      return `${advice.kind === "wait" ? "Quieter at" : "Quiet forecast at"} ${localTime(advice.start)}${tomorrow ? " tomorrow" : ""}${props.standalone ? ` · ~${formatOccupancy(advice.percentage)}` : ""}`;
    }
  }
});

/* Home marks the ends of the day and now, unless they would touch. */
const homeTicks = computed(() => {
  const last = bars.value.length - 1;
  const now = bars.value.findIndex((bar) => bar.kind === "live");
  const near = Math.max(1, Math.ceil(bars.value.length / 5));
  return new Map(
    [
      [0, now < 0 || now > near],
      [last, now < 0 || last - now > near],
      [now, now >= 0],
    ].flatMap(([index, shown]) =>
      shown
        ? [
            [
              index as number,
              index === now
                ? "now"
                : localTime(bars.value[index as number].start),
            ],
          ]
        : [],
    ) as [number, string][],
  );
});
/** Narrow cards have no room for the end of the day next to "now". */
const nearNow = (index: number) => {
  const now = bars.value.findIndex((bar) => bar.kind === "live");
  return (
    now >= 0 &&
    index !== now &&
    Math.abs(index - now) < bars.value.length * 0.34
  );
};
function showTick(index: number) {
  const last = bars.value.length - 1;
  const stride = Math.max(2, Math.ceil(last / 4));
  return (
    index === 0 || index === last || (index < last - 1 && index % stride === 0)
  );
}
const tickLabel = (bar: Bar, index: number) =>
  props.standalone
    ? showTick(index) && localTime(bar.start)
    : homeTicks.value.get(index);
function barValue(bar: Bar) {
  if (bar.percentage === null) return "";
  const isLive = bar.kind === "live";
  if (!counted.value)
    return formatOccupancy(bar.percentage, isLive ? "live" : "aggregate");
  return peopleLabel(
    isLive
      ? counted.value.now(bar.percentage)
      : counted.value.people(bar.percentage),
  );
}
/* Home shows the shape of the day: the busiest hour is the tallest bar, unless
   the whole day is quiet. */
const barFill = (bar: Bar) => fill(bar.percentage!, bar.kind === "live");
const tallest = computed(() =>
  props.standalone
    ? 100
    : Math.max(
        50,
        ...bars.value
          .filter((bar) => bar.percentage !== null)
          .map((bar) => barFill(bar)),
      ),
);
const barHeight = (bar: Bar) => (barFill(bar) / tallest.value) * 100;
const barLabel = (bar: Bar) =>
  `${localTime(bar.start)} · ${bar.label}${bar.percentage === null ? "" : ` ${barValue(bar)}`}`;

const chartPoints = computed(() =>
  bars.value.map((bar, index) => ({
    x: (index + 0.5) / bars.value.length,
    y: bar.percentage === null ? undefined : 1 - barHeight(bar) / 100,
    label: localTime(bar.start),
    values: [
      bar.percentage === null ? "No data" : bar.label + " · " + barValue(bar),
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
    data.value = await loadStudio(
      Number((event.target as HTMLSelectElement).value),
    );
    clock.value = Date.now();
    error.value = "";
  } catch {
    error.value = "Could not load the selected gym.";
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
    :title="standalone ? 'Live occupancy' : 'Gym'"
    :icon="standalone ? undefined : 'gymOccupancy'"
    :href="standalone ? undefined : '/training#occupancy'"
    heading-id="gym-occupancy-heading"
    :heading-level="standalone ? 2 : 3"
    v-if="data?.studios.length"
    v-bind="$attrs"
    class="gym-occupancy"
    :class="
      standalone
        ? 'dashboard-panel dashboard-inset gym-occupancy-standalone'
        : 'gym-occupancy-home'
    "
    aria-labelledby="gym-occupancy-heading"
    :data-level="level"
    :refresh-error="!standalone && error ? error : undefined"
    @retry="load"
  >
    <template v-if="standalone && data.studios.length > 1" #controls>
      <label class="gym-occupancy-picker">
        <span class="visually-hidden">Gym</span>
        <select
          :value="data.studio?.id ?? ''"
          :disabled="saving"
          @change="changeGym"
        >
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
      <div v-if="!standalone" class="gym-occupancy-now">
        <template v-if="live && level">
          <WidgetMetric
            v-if="livePeople !== undefined"
            :value="peopleCount(livePeople)"
            :unit="Math.round(livePeople) === 1 ? 'person' : 'people'"
          />
          <WidgetMetric v-else :value="formatOccupancy(live.percentage)" />
          <p class="gym-occupancy-level">{{ levelLabels[level] }}</p>
        </template>
        <template v-else>
          <p class="gym-occupancy-none">No live reading</p>
          <p v-if="latest" class="widget-metric-label">{{ freshness }}</p>
        </template>
      </div>
      <div v-else class="gym-occupancy-stat">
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
            <span class="home-note">{{ levelLabels[level] }} occupancy</span>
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
        <div v-if="latest || trend" class="gym-occupancy-details">
          <p v-if="trend" class="home-note">{{ trend }}</p>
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
              :class="[bar.kind, { quieter: bar.start === quieterStart }]"
              :data-chart-position="index"
              :aria-label="barLabel(bar)"
            >
              <span
                v-if="bar.percentage !== null"
                class="gym-occupancy-meter"
                :style="{ height: `${barHeight(bar)}%` }"
              ></span>
              <span
                v-if="tickLabel(bar, index)"
                class="gym-occupancy-tick"
                :class="{ 'near-now': !standalone && nearNow(index) }"
                aria-hidden="true"
                >{{ tickLabel(bar, index) }}</span
              >
            </li>
          </ul>
        </ChartInspection>
        <figcaption v-if="standalone" class="gym-occupancy-legend">
          <span class="observed-key">Observed</span
          ><span class="forecast-key">Forecast</span>
        </figcaption>
      </figure>
    </div>
    <WidgetState
      v-else-if="!standalone"
      title="No gym selected"
      icon="gymOccupancy"
      action="Choose a gym"
      @action="navigate('/more?settings=preferences#occupancy-display')"
    />

    <template v-if="data.studio && (standalone || gymAdvice)" #footer>
      <p
        v-if="gymAdvice"
        class="home-note"
        :class="{
          'gym-occupancy-quieter':
            quieterStart !== undefined || data.recommendation?.kind === 'now',
        }"
      >
        <strong>{{ gymAdvice }}</strong>
      </p>
      <WidgetAction
        v-if="standalone"
        href="/more?settings=preferences#bedtime"
        icon="calendar"
        >Bedtime</WidgetAction
      >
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
    title="Gym"
    icon="gymOccupancy"
    v-bind="$attrs"
    aria-label="Gym"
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
