<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import "./gym-occupancy.css";

type Gym = { id: number; name: string; timeZone: string };
type Point = { start: number; percentage: number };
type Forecast = { start: number; baseline: number | null; provider: number | null };
type Bar = { start: number; percentage: number | null; kind: "observed" | "forecast" | "live" | "missing"; label: string };
type TrainingBlock = { weekday: string; start: string; end: string };
type Occupancy = {
  trainingBlocks?: TrainingBlock[];
  recommendedWindow?: { start: number; end: number } | null;
  studios: Gym[];
  studio: Gym | null;
  state?: "missing" | "stale" | "valid";
  latest?: { percentage: number; sampledAt: number; hourEnd: number } | null;
  observed?: Point[];
  forecasts?: Forecast[];
};

const hour = 3_600_000;
const data = ref<Occupancy>();
const error = ref("");
const saving = ref(false);
const clock = ref(Date.now());
const timeZone = computed(() => data.value?.studio?.timeZone);
const timeFormatter = computed(() => new Intl.DateTimeFormat("en-GB", {
  timeZone: timeZone.value, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}));
const dayFormatter = computed(() => new Intl.DateTimeFormat("en-CA", { timeZone: timeZone.value }));
const localTime = (time: number) => timeFormatter.value.format(time);
const latest = computed(() => data.value?.latest);
const live = computed(() => {
  const sample = latest.value;
  return sample && data.value?.state === "valid" && sample.hourEnd > clock.value
    ? { start: sample.hourEnd - hour, percentage: sample.percentage } : null;
});
const level = computed(() => {
  const percentage = live.value?.percentage;
  if (percentage === undefined) return null;
  if (percentage < 40) return "low";
  if (percentage < 70) return "moderate";
  return "high";
});
const levelLabels = { low: "Low occupancy", moderate: "Moderate occupancy", high: "High occupancy" };
const freshness = computed(() => {
  if (!latest.value) return "";
  const minutes = Math.max(0, Math.floor((clock.value - latest.value.sampledAt) / 60_000));
  if (!minutes) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  return `Last reading at ${localTime(latest.value.sampledAt)}`;
});
const predictions = computed(() => (data.value?.forecasts ?? []).flatMap(slot => {
  const percentage = slot.baseline ?? slot.provider;
  return percentage === null ? [] : [{
    start: slot.start, percentage, label: slot.baseline !== null ? "Forecast" : "GYMPOD forecast",
  }];
}).sort((a, b) => a.start - b.start));

const bars = computed(() => {
  const slots = new Map<number, Bar>();
  for (const point of predictions.value) slots.set(point.start, { ...point, kind: "forecast" });
  for (const point of data.value?.observed ?? [])
    slots.set(point.start, { ...point, kind: "observed", label: "Observed" });
  if (live.value) slots.set(live.value.start, { ...live.value, kind: "live", label: "Live" });
  const anchor = live.value?.start ?? predictions.value[0]?.start ?? data.value?.observed?.at(-1)?.start;
  if (anchor === undefined) return [];

  const date = dayFormatter.value.format(anchor);
  let first = anchor;
  while (dayFormatter.value.format(first - hour) === date) first -= hour;
  const day: Bar[] = [];
  for (let start = first; dayFormatter.value.format(start) === date; start += hour)
    day.push(slots.get(start) ?? { start, percentage: null, kind: "missing", label: "No data" });
  const firstReading = day.findIndex(bar => bar.percentage !== null);
  if (firstReading < 0) return [];
  let lastReading = day.length - 1;
  while (day[lastReading]?.percentage === null) lastReading--;
  // Keep gaps between readings and give short series six hours of context.
  const start = Math.min(firstReading, Math.max(0, lastReading - 5));
  const end = Math.max(lastReading, Math.min(day.length - 1, start + 5));
  return day.slice(start, end + 1);
});

const upcoming = computed(() => predictions.value.filter(slot => slot.start > clock.value));
const trend = computed(() => {
  const sample = live.value;
  const next = upcoming.value[0];
  if (!sample || !next || next.start !== sample.start + hour) return "";
  const step = next.percentage - sample.percentage;
  if (Math.abs(step) < 4) return "";
  const direction = Math.sign(step);
  let last = next;
  for (const slot of upcoming.value.slice(1)) {
    if (slot.start !== last.start + hour || (slot.percentage - last.percentage) * direction <= 0) break;
    last = slot;
  }
  return `Expected to ${direction > 0 ? "increase" : "decrease"} until ${localTime(last.start)}`;
});
const quietest = computed(() => {
  let best: { start: number; average: number } | undefined;
  for (const [index, slot] of upcoming.value.entries()) {
    const next = upcoming.value[index + 1];
    if (!next || next.start !== slot.start + hour) continue;
    const average = (slot.percentage + next.percentage) / 2;
    if (!best || average < best.average) best = { start: slot.start, average };
  }
  return best ? `${localTime(best.start)}–${localTime(best.start + 2 * hour)}` : "";
});

const preferredTimes = computed(() => data.value?.trainingBlocks ?? []);
const suggestedTime = computed(() => {
  if (!preferredTimes.value.length) return quietest.value;
  const window = data.value?.recommendedWindow;
  if (!window || window.start <= clock.value) return "";
  const day = dayFormatter.value;
  const later = day.format(window.start) !== day.format(clock.value);
  const date = later ? new Intl.DateTimeFormat("en-GB", { timeZone: timeZone.value,
    weekday: "short", day: "numeric", month: "short" }).format(window.start) + " · " : "";
  return date + localTime(window.start) + "–" + localTime(window.end);
});

function showTick(index: number) {
  const last = bars.value.length - 1;
  const stride = Math.max(2, Math.ceil(last / 4));
  return index === 0 || index === last || (index < last - 1 && index % stride === 0);
}
function barLabel(bar: Bar) {
  return `${localTime(bar.start)} · ${bar.label}${bar.percentage === null ? "" : ` ${Math.round(bar.percentage)}%`}`;
}

async function load() {
  clock.value = Date.now();
  if (saving.value) return;
  try { data.value = await apiJson<Occupancy>("/training/occupancy"); error.value = ""; }
  catch {
    if (data.value?.studio) {
      error.value = "Could not refresh gym occupancy.";
      if (data.value.state === "valid") data.value.state = "stale";
    }
  }
}

async function changeGym(event: Event) {
  saving.value = true;
  try {
    const value = (event.target as HTMLSelectElement).value;
    const studioId = value === "" ? null : Number(value);
    data.value = await apiJson<Occupancy>("/training/occupancy/preference", {
      method: "PUT", body: JSON.stringify({ studioId }),
    });
    clock.value = Date.now();
    error.value = "";
  } catch { error.value = "Could not save your preferred gym."; }
  finally { saving.value = false; }
}

let timer: ReturnType<typeof setInterval> | undefined;
function startPolling() {
  if (timer !== undefined) return;
  void load();
  timer = setInterval(() => { void load(); }, 60_000);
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
  <section v-if="data?.studios.length" class="home-card gym-occupancy"
    aria-labelledby="gym-occupancy-heading" :data-level="level">
    <header class="home-card-heading">
      <h3 id="gym-occupancy-heading"><AppIcon name="analysis" />Gym Occupancy</h3>
      <label class="gym-occupancy-picker">
        <span class="visually-hidden">Preferred gym</span>
        <select :value="data.studio?.id ?? ''" :disabled="saving" @change="changeGym">
          <option value="">{{ data.studio ? "Hide occupancy" : "Choose a gym" }}</option>
          <option v-for="gym in data.studios" :key="gym.id" :value="gym.id">{{ gym.name }}</option>
        </select>
      </label>
    </header>

    <div v-if="data.studio" class="gym-occupancy-summary" :class="{ 'has-chart': bars.length }">
      <div>
        <template v-if="live && level">
          <div class="gym-occupancy-reading">
            <strong class="home-number">{{ live.percentage }}%</strong>
            <span class="home-note">{{ levelLabels[level] }}</span>
          </div>
        </template>
        <p v-else-if="latest && (data.state === 'stale' || data.state === 'valid')" class="home-note gym-occupancy-status">
          Live data is stale. Last reading {{ latest.percentage }}%.
        </p>
        <p v-else class="home-note gym-occupancy-status">No current occupancy reading.</p>
        <div v-if="trend || latest" class="gym-occupancy-details">
          <p v-if="trend" class="home-note">{{ trend }}</p>
          <time v-if="latest" class="home-note gym-occupancy-freshness"
            :datetime="new Date(latest.sampledAt).toISOString()" :title="`Observed at ${localTime(latest.sampledAt)}`">
            {{ freshness }}
          </time>
        </div>
      </div>

      <figure v-if="bars.length" class="gym-occupancy-chart" :style="{ '--chart-width': `${bars.length * 38}px` }">
        <ul class="gym-occupancy-bars" aria-label="Today's occupancy by hour">
          <li v-for="(bar, index) in bars" :key="bar.start" :class="bar.kind"
            :title="barLabel(bar)" :aria-label="barLabel(bar)">
            <span v-if="bar.percentage !== null" class="gym-occupancy-meter" :style="{ height: `${bar.percentage}%` }"></span>
            <span v-if="showTick(index)" class="gym-occupancy-tick" aria-hidden="true">{{ localTime(bar.start) }}</span>
          </li>
        </ul>
        <figcaption class="gym-occupancy-legend">
          <span class="observed-key">Observed</span><span class="forecast-key">Forecast</span>
        </figcaption>
      </figure>
    </div>

    <div v-if="data.studio" class="gym-occupancy-footer">
      <p v-if="suggestedTime" class="home-note">
        <span class="visually-hidden">{{ preferredTimes.length ? "Quietest time in your training blocks" : "Quietest upcoming window" }} </span>
        <span aria-hidden="true">Quietest · </span><strong>{{ suggestedTime }}</strong>
      </p>
      <p v-else-if="preferredTimes.length" class="home-note">No forecast matches your preferred times yet.</p>
      <a class="home-widget-action" href="/more?settings=activity#training-times"><AppIcon name="calendar" :size="16" />Training times</a>
    </div>
    <p v-if="error" role="status" class="home-note gym-occupancy-status">{{ error }}</p>
  </section>
</template>
