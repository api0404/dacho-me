<script setup lang="ts">
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import type { OccupancyDisplay } from "../training/occupancy-model";

const saved = ref<OccupancyDisplay>();
const unit = ref<OccupancyDisplay["unit"]>("people");
const capacity = ref(25);
const busy = ref(false);
const error = ref("");
const message = ref("");
const endpoint = "/training/occupancy/display";

function apply(value: OccupancyDisplay) {
  saved.value = value;
  unit.value = value.unit;
  capacity.value = value.capacity;
}
async function load() {
  error.value = "";
  try {
    apply(await apiJson<OccupancyDisplay>(endpoint, { cache: "no-store" }));
  } catch {
    error.value = "Could not load occupancy display settings.";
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
    apply(
      await apiJson<OccupancyDisplay>(endpoint, {
        method: "PUT",
        body: JSON.stringify({ unit: unit.value, capacity: capacity.value }),
      }),
    );
    message.value = "Occupancy display saved.";
  } catch {
    error.value = "Could not save occupancy display settings.";
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>

<template>
  <section
    id="occupancy-display"
    class="dashboard-panel dashboard-inset occupancy-display-settings"
    aria-labelledby="occupancy-display-heading"
  >
    <h2 id="occupancy-display-heading">Gym occupancy display</h2>
    <InlineNotice v-if="error" tone="error">
      {{ error }}
      <button v-if="!saved" type="button" @click="load">Retry</button>
    </InlineNotice>
    <LoadingSkeleton
      v-if="!saved && !error"
      label="Loading occupancy display…"
    />
    <form v-if="saved" @submit.prevent="save">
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
        :disabled="busy || (unit === saved.unit && capacity === saved.capacity)"
      >
        Save occupancy display
      </button>
      <InlineNotice v-if="message">{{ message }}</InlineNotice>
    </form>
  </section>
</template>

<style scoped>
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
