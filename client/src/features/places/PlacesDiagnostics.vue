<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import DateRangePicker from "../../shared/DateRangePicker.vue";
import { onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import PlacesDisclosure from "./PlacesDisclosure.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import {
  canCreateZoneAt,
  coordinate,
  stampLabel,
  type Config,
  type Coordinate,
  type Measurement,
} from "./model";
const props = defineProps<{
  config: Config;
  initialFrom: string;
  initialTo: string;
  initialDevice: string;
  initialZone: string;
  initialCategory: string;
}>();
const emit = defineEmits<{ createZone: [point: Coordinate] }>();
const from = ref(props.initialFrom || props.config.today),
  to = ref(props.initialTo || props.config.today);
const device = ref(props.initialDevice),
  zone = ref(props.initialZone),
  category = ref(props.initialCategory);
const raw = ref<Measurement[]>(),
  next = ref<string | null>(null),
  busy = ref(false),
  error = ref("");
let controller: AbortController | undefined;
let applied = "";
async function load(more = false) {
  controller?.abort();
  const request = (controller = new AbortController());
  busy.value = true;
  error.value = "";
  if (!more) {
    raw.value = undefined;
    next.value = null;
    applied = new URLSearchParams(
      Object.entries({
        from: from.value,
        to: to.value,
        device: device.value,
        zone: zone.value,
        category: category.value,
      }).filter(([, value]) => !!value),
    ).toString();
  }
  try {
    const result = await apiJson<{ items: Measurement[]; next: string | null }>(
      "/places/measurements?" +
        applied +
        (more && next.value ? "&cursor=" + encodeURIComponent(next.value) : ""),
      { cache: "no-store", signal: request.signal },
    );
    if (!request.signal.aborted) {
      raw.value = [...(more ? (raw.value ?? []) : []), ...result.items];
      next.value = result.next;
    }
  } catch (cause) {
    if (!request.signal.aborted)
      error.value = errorMessage(cause, "Could not load measurements.");
  } finally {
    if (!request.signal.aborted) busy.value = false;
  }
}
onUnmounted(() => controller?.abort());
</script>
<template>
  <section
    class="places-section places-panel dashboard-panel dashboard-inset"
    aria-label="Tracking diagnostics"
  >
    <h2>Diagnostics</h2>
    <PlacesDisclosure label="Location measurements" icon="analysis">
      <form class="places-form" @submit.prevent="load()">
        <div class="places-grid two">
          <DateRangePicker
            v-model:from="from"
            v-model:to="to"
            required
            :max="config.today"
          />
          <label
            >Device<select v-model="device" aria-label="Diagnostic device">
              <option value="">All devices</option>
              <option
                v-for="item in config.devices"
                :key="item.id"
                :value="item.id"
              >
                {{ item.name }}
              </option>
            </select></label
          >
          <label
            >Zone<select v-model="zone" aria-label="Diagnostic zone">
              <option value="">All zones</option>
              <option
                v-for="item in config.zones"
                :key="item.id"
                :value="item.id"
              >
                {{ item.name }}
              </option>
            </select></label
          >
          <label
            >Category<select
              v-model="category"
              aria-label="Diagnostic category"
            >
              <option value="">All categories</option>
              <option v-for="item in config.categories" :key="item">
                {{ item }}
              </option>
            </select></label
          >
        </div>
        <button type="submit" :disabled="busy">Show measurements</button>
      </form>
      <InlineNotice v-if="error" tone="error" role="alert">{{
        error
      }}</InlineNotice>
      <template v-if="raw">
        <p v-if="!raw.length" class="muted">No measurements in this range.</p>
        <ul v-else class="places-list diagnostic-measurements">
          <li v-for="event in raw" :key="event.id" class="places-entry">
            <div>
              <strong>{{
                event.kind === "transition"
                  ? (event.transition ?? "Transition") +
                    (event.region ? " · " + event.region : "")
                  : event.lat === null || event.lon === null
                    ? "Location"
                    : coordinate({ lat: event.lat, lon: event.lon })
              }}</strong>
              <small
                >{{ stampLabel(event.stamp, config.settings.timezone) }} ·
                {{
                  config.devices.find((item) => item.id === event.device_id)
                    ?.name ?? "Device"
                }}<template v-if="event.accuracy !== null">
                  · ±{{ event.accuracy }} m</template
                ></small
              >
            </div>
            <button
              v-if="
                event.lat !== null &&
                event.lon !== null &&
                canCreateZoneAt(event, config.zones)
              "
              type="button"
              @click="emit('createZone', { lat: event.lat, lon: event.lon })"
            >
              Create zone
            </button>
          </li>
        </ul>
        <button v-if="next" type="button" :disabled="busy" @click="load(true)">
          Load more measurements
        </button>
      </template>
    </PlacesDisclosure>
  </section>
</template>
<style scoped>
.diagnostic-measurements {
  width: 100%;
}
</style>
