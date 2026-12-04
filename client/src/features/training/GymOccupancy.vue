<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import "./gym-occupancy.css";

type Gym = { id: number; name: string; timeZone: string };
type Point = { start: number; percentage: number };
type Forecast = { start: number; baseline: number | null; provider: number | null };
type Bar = { start: number; percentage: number | null; kind: "observed" | "forecast" | "live" | "missing"; label: string };
type TrainingBlock = { weekday: string; start: string; end: string };
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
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
const editingSchedule = ref(false);
const scheduleError = ref("");
const draft = ref<TrainingBlock[]>([]);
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
  // Keep the daytime scale steady while still showing overnight measurements when present.
  return day.some(bar => bar.percentage !== null && localTime(bar.start) < "06:00")
    ? day : day.filter(bar => localTime(bar.start) >= "06:00");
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

function openSchedule() {
  draft.value = preferredTimes.value.map(block => ({ ...block }));
  scheduleError.value = "";
  editingSchedule.value = true;
}

async function saveSchedule() {
  if (draft.value.some(block => !block.start || !block.end || block.start >= block.end)) {
    scheduleError.value = "Each training block must end after it starts.";
    return;
  }
  saving.value = true;
  scheduleError.value = "";
  try {
    data.value = await apiJson<Occupancy>("/training/occupancy/training-blocks", {
      method: "PUT", body: JSON.stringify({ blocks: draft.value }),
    });
    clock.value = Date.now();
    editingSchedule.value = false;
  } catch { scheduleError.value = "Could not save your training times."; }
  finally { saving.value = false; }
}

const ticks = new Set(["00:00", "06:00", "10:00", "14:00", "18:00", "22:00"]);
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
    editingSchedule.value = false;
  } catch { error.value = "Could not save your preferred gym."; }
  finally { saving.value = false; }
}

let timer: ReturnType<typeof setInterval>;
onMounted(() => { void load(); timer = setInterval(() => { void load(); }, 60_000); });
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section v-if="data?.studios.length" class="dashboard-panel dashboard-inset gym-occupancy"
    aria-labelledby="gym-occupancy-heading" :data-level="level">
    <header class="gym-occupancy-header">
      <div>
        <h2 id="gym-occupancy-heading">Gym Occupancy</h2>
        <label class="gym-occupancy-picker">
          <span class="visually-hidden">Preferred gym</span>
          <select :value="data.studio?.id ?? ''" :disabled="saving" @change="changeGym">
            <option value="">{{ data.studio ? "Hide occupancy" : "Choose a gym" }}</option>
            <option v-for="gym in data.studios" :key="gym.id" :value="gym.id">{{ gym.name }}</option>
          </select>
        </label>
      </div>
      <time v-if="data.studio && latest" class="gym-occupancy-freshness"
        :datetime="new Date(latest.sampledAt).toISOString()" :title="`Observed at ${localTime(latest.sampledAt)}`">{{ freshness }}</time>
    </header>

    <div v-if="live && level" class="gym-occupancy-reading">
      <strong class="gym-occupancy-value">{{ live.percentage }}%</strong>
      <div>
        <strong class="gym-occupancy-level">{{ levelLabels[level] }}</strong>
        <p v-if="trend">{{ trend }}</p>
      </div>
    </div>
    <p v-else-if="latest && (data.state === 'stale' || data.state === 'valid')" class="gym-occupancy-status muted">
      Live data is stale. Last reading {{ latest.percentage }}%.
    </p>
    <p v-else-if="data.studio" class="gym-occupancy-status muted">No current occupancy reading.</p>

    <figure v-if="bars.length" class="gym-occupancy-chart">
      <ul class="gym-occupancy-bars" aria-label="Today's occupancy by hour">
        <li v-for="bar in bars" :key="bar.start" :class="bar.kind"
          :title="barLabel(bar)" :aria-label="barLabel(bar)">
          <span v-if="bar.percentage !== null" class="gym-occupancy-meter" :style="{ height: `${bar.percentage}%` }"></span>
          <span v-if="ticks.has(localTime(bar.start))" class="gym-occupancy-tick" aria-hidden="true">{{ localTime(bar.start) }}</span>
        </li>
      </ul>
      <figcaption class="gym-occupancy-legend">
        <span class="observed-key">Observed</span><span class="forecast-key">Forecast</span>
      </figcaption>
    </figure>

    <div v-if="suggestedTime" class="gym-occupancy-window">
      <span>{{ preferredTimes.length ? "Quietest time in your training blocks" : "Quietest upcoming window" }}</span>
      <strong>{{ suggestedTime }}</strong>
    </div>
    <p v-else-if="data.studio && preferredTimes.length" class="gym-occupancy-status muted">
      No forecast matches your preferred times yet.
    </p>
    <div v-if="data.studio" class="gym-occupancy-schedule">
      <button v-if="!editingSchedule" type="button" class="gym-occupancy-settings"
        @click="openSchedule">Training times</button>
      <form v-else aria-label="Preferred training times" @submit.prevent="saveSchedule">
        <p class="muted">Set weekly times in your gym’s time zone.</p>
        <fieldset v-for="(block, index) in draft" :key="index" class="gym-occupancy-block">
          <legend class="visually-hidden">Training block {{ index + 1 }}</legend>
          <label>Day
            <select v-model="block.weekday" aria-label="Day" :disabled="saving">
              <option v-for="day in weekdays" :key="day" :value="day.toUpperCase()">{{ day }}</option>
            </select>
          </label>
          <label>Starts<input v-model="block.start" type="time" required :disabled="saving"></label>
          <label>Ends<input v-model="block.end" type="time" required :disabled="saving"></label>
          <button type="button" :disabled="saving" :aria-label="'Remove training block ' + (index + 1)"
            @click="draft.splice(index, 1)">Remove</button>
        </fieldset>
        <div class="gym-occupancy-schedule-actions">
          <button type="button" :disabled="saving || draft.length >= 14"
            @click="draft.push({ weekday: 'MONDAY', start: '17:00', end: '20:00' })">Add time block</button>
          <button type="submit" class="dashboard-primary" :disabled="saving">Save training times</button>
          <button type="button" :disabled="saving" @click="editingSchedule = false">Cancel</button>
        </div>
        <p v-if="scheduleError" class="gym-occupancy-status" role="status">{{ scheduleError }}</p>
      </form>
    </div>
    <p v-if="error" role="status" class="gym-occupancy-status muted">{{ error }}</p>
  </section>
</template>
