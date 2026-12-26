<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import type { OccupancyDisplay } from "../training/occupancy-model";

type Gym = { id: number; name: string };
type Preference = { studios: Gym[]; studio: Gym | null };
const panel = ref<HTMLElement>();
const saved = ref<OccupancyDisplay>();
const gyms = ref<Gym[]>([]);
const savedGym = ref<number | null>(null);
const gym = ref<number | null>(null);
const unit = ref<OccupancyDisplay["unit"]>("people");
const capacity = ref(25);
const busy = ref(false);
const error = ref("");
const message = ref("");
const endpoint = "/training/occupancy/display";

const displayChanged = computed(
  () =>
    unit.value !== saved.value?.unit || capacity.value !== saved.value.capacity,
);
const gymChanged = computed(() => gym.value !== savedGym.value);

function applyGym(value: Preference) {
  gyms.value = value.studios;
  savedGym.value = gym.value = value.studio?.id ?? null;
}
function apply(value: OccupancyDisplay) {
  saved.value = value;
  unit.value = value.unit;
  capacity.value = value.capacity;
}
async function load() {
  error.value = "";
  try {
    const [display, preference] = await Promise.all([
      apiJson<OccupancyDisplay>(endpoint, { cache: "no-store" }),
      apiJson<Preference>("/training/occupancy", { cache: "no-store" }),
    ]);
    applyGym(preference);
    apply(display);
  } catch {
    error.value = "Could not load gym occupancy settings.";
  }
}
async function save() {
  if (
    !Number.isInteger(capacity.value) ||
    capacity.value < 1 ||
    capacity.value > 10000
  )
    return;
  busy.value = true;
  error.value = message.value = "";
  try {
    if (gymChanged.value)
      applyGym(
        await apiJson<Preference>("/training/occupancy/preference", {
          method: "PUT",
          body: JSON.stringify({ studioId: gym.value }),
        }),
      );
    if (displayChanged.value)
      apply(
        await apiJson<OccupancyDisplay>(endpoint, {
          method: "PUT",
          body: JSON.stringify({ unit: unit.value, capacity: capacity.value }),
        }),
      );
    message.value = "Gym occupancy settings saved.";
  } catch {
    error.value = "Could not save gym occupancy settings.";
  } finally {
    busy.value = false;
  }
}
onMounted(async () => {
  await load();
  if (location.hash === "#occupancy-display") {
    await nextTick();
    panel.value?.scrollIntoView({ block: "start" });
    panel.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <section
    id="occupancy-display"
    ref="panel"
    class="dashboard-panel dashboard-inset occupancy-display-settings"
    aria-labelledby="occupancy-display-heading"
    tabindex="-1"
  >
    <h2 id="occupancy-display-heading">Gym occupancy</h2>
    <InlineNotice v-if="error" tone="error">
      {{ error }}
      <button v-if="!saved" type="button" @click="load">Retry</button>
    </InlineNotice>
    <LoadingSkeleton
      v-if="!saved && !error"
      label="Loading gym occupancy settings…"
    />
    <form v-if="saved" @submit.prevent="save">
      <label v-if="gyms.length"
        >Gym on Home
        <select v-model="gym" :disabled="busy">
          <option :value="null">None</option>
          <option v-for="item in gyms" :key="item.id" :value="item.id">
            {{ item.name }}
          </option>
        </select>
      </label>
      <label
        >Display unit
        <select v-model="unit" :disabled="busy">
          <option value="people">Estimated people</option>
          <option value="percent">Percentage</option>
        </select>
      </label>
      <label
        >People at 100% occupancy
        <input
          v-model.number="capacity"
          type="number"
          min="1"
          max="10000"
          step="1"
          required
          :disabled="busy"
        />
      </label>
      <p class="muted">
        Default: 25 people. The estimate uses the assumed reference capacity,
        not a confirmed headcount. A 5% provider reading is ambiguous; 100% may
        be saturated. Raw data and forecasts remain unchanged.
      </p>
      <button
        class="dashboard-primary"
        type="submit"
        :disabled="busy || (!displayChanged && !gymChanged)"
      >
        Save gym occupancy
      </button>
      <InlineNotice v-if="message">{{ message }}</InlineNotice>
    </form>
  </section>
</template>

<style scoped>
.occupancy-display-settings {
  scroll-margin-block-start: 72px;
}
.occupancy-display-settings form {
  display: grid;
  gap: 10px;
}
.occupancy-display-settings label {
  display: grid;
  gap: 4px;
  max-inline-size: 16rem;
}
.occupancy-display-settings form p {
  margin: 0;
}
.occupancy-display-settings button {
  justify-self: start;
}
</style>
