<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";

type Gym = { id: number; name: string; timeZone: string };
type Point = { start: number; percentage: number };
type Forecast = { start: number; baseline: number | null; provider: number | null };
type Occupancy = {
  studios: Gym[];
  studio: Gym | null;
  state?: "missing" | "stale" | "valid";
  latest?: { percentage: number; sampledAt: number } | null;
  observed?: Point[];
  forecasts?: Forecast[];
};
const data = ref<Occupancy>();
const error = ref("");
const saving = ref(false);
const bars = computed(() => {
  const points = [
    ...(data.value?.observed ?? []).map(point => ({ ...point, type: "Observed" })),
    ...(data.value?.forecasts ?? []).filter(point => point.baseline !== null || point.provider !== null)
      .map(point => ({ start: point.start, percentage: point.baseline ?? point.provider!,
        type: point.baseline !== null ? "Forecast" : "GYMPOD forecast" })),
  ].sort((a, b) => a.start - b.start);
  if (!points.length) return [];
  const result: { start: number; percentage: number | null; type: string }[] = [];
  const byTime = new Map(points.map(point => [point.start, point]));
  for (let start = points[0]!.start; start <= points.at(-1)!.start; start += 3_600_000) {
    result.push(byTime.get(start) ?? { start, percentage: null, type: "Missing" });
  }
  return result;
});

function localTime(time: number) {
  return new Intl.DateTimeFormat(undefined, { timeZone: data.value?.studio?.timeZone,
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(time);
}
function hourLabel(time: number) {
  const part = new Intl.DateTimeFormat(undefined, { timeZone: data.value?.studio?.timeZone,
    hour: "2-digit", hourCycle: "h23" }).formatToParts(time).find(value => value.type === "hour")?.value;
  return part && Number(part) % 3 === 0 ? part : undefined;
}
function barLabel(bar: { start: number; type: string; percentage: number | null }) {
  return `${localTime(bar.start)} · ${bar.type}${bar.percentage === null ? "" : ` ${Math.round(bar.percentage)}%`}`;
}

async function load() {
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
    error.value = "";
  } catch { error.value = "Could not save your preferred gym."; }
  finally { saving.value = false; }
}

let timer: ReturnType<typeof setInterval>;
onMounted(() => { void load(); timer = setInterval(() => { void load(); }, 60_000); });
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section v-if="data?.studios.length" class="dashboard-panel dashboard-inset gym-occupancy" aria-labelledby="gym-occupancy-heading">
    <div class="training-section-title">
      <h2 id="gym-occupancy-heading">Gym Occupancy</h2>
      <label>Preferred gym
        <select :value="data.studio?.id ?? ''" :disabled="saving" @change="changeGym">
          <option value="">Hide occupancy</option>
          <option v-for="gym in data.studios" :key="gym.id" :value="gym.id">{{ gym.name }}</option>
        </select>
      </label>
    </div>
    <p v-if="data.state === 'valid' && data.latest">
      <strong class="gym-occupancy-value">{{ data.latest.percentage }}%</strong>
      <span class="muted"> · Observed at {{ localTime(data.latest.sampledAt) }}</span>
    </p>
    <p v-else-if="data.state === 'stale' && data.latest" class="muted">
      Live data is stale. Last reading {{ data.latest.percentage }}% at {{ localTime(data.latest.sampledAt) }}.
    </p>
    <p v-else-if="data.studio" class="muted">No current occupancy reading.</p>
    <div v-if="bars.length" class="gym-occupancy-chart">
      <div class="gym-occupancy-legend muted"><span>Observed</span><span>Forecast</span></div>
      <ul class="gym-occupancy-bars" aria-label="Today's occupancy by hour">
        <li v-for="bar in bars" :key="bar.start" :class="{ forecast: bar.type !== 'Observed' }"
          :title="barLabel(bar)" :aria-label="barLabel(bar)">
          <span v-if="bar.percentage !== null" class="gym-occupancy-meter" :style="{ height: `${bar.percentage}%` }"></span>
          <small v-if="hourLabel(bar.start)">{{ hourLabel(bar.start) }}</small>
        </li>
      </ul>
    </div>
    <p v-if="error" role="status" class="muted">{{ error }}</p>
  </section>
</template>
