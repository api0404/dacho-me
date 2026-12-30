<script setup lang="ts">
import { computed, ref } from "vue";
import { useAccountPreference } from "../../shared/mobile/preferences";
import { formatDay } from "../nutrition/types";
import {
  canonicalField,
  fieldLabel,
  fieldUnit,
  formatValue,
  type latestMeasurements,
} from "./bodyModel";
type Item = ReturnType<typeof latestMeasurements>[number];
const props = defineProps<{
  values: Item[];
  ratios: {
    label: string;
    reading?: { value: number; date: string; detail: string };
  }[];
  lastSession?: string;
  metric: string;
}>();
const emit = defineEmits<{ select: [string]; start: ["guided" | "quick"] }>();
const pinned = useAccountPreference<string[]>(
  "body-measurements:overview-fields",
  [],
  (value) =>
    Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === "string")
          .slice(0, 3)
      : [],
);
const configuring = ref(false);
const available = computed(() => props.values.filter((item) => item.latest));
const featured = computed(() => {
  const requested = pinned.value.length
    ? pinned.value
    : ["Shoulder circumference (cm)", "Waist circumference (cm)"];
  const matched = requested.flatMap((field) =>
    available.value.filter(
      (item) => canonicalField(item.field) === canonicalField(field),
    ),
  );
  const fallback = available.value.filter(
    (item) => fieldLabel(item.field) !== "Height",
  );
  return (
    matched.length ? matched : fallback.length ? fallback : available.value
  ).slice(0, 3);
});
/** What the overview already shows is not repeated below it. */
const others = computed(() =>
  available.value.filter((item) => !featured.value.includes(item)),
);
const unmeasured = computed(() =>
  props.values
    .filter((item) => !item.latest)
    .map((item) => fieldLabel(item.field)),
);
const readyRatios = computed(() => props.ratios.filter((item) => item.reading));
const missingRatios = computed(() =>
  props.ratios.filter((item) => !item.reading).map((item) => item.label),
);
function toggle(field: string) {
  const current = pinned.value.length
    ? pinned.value
    : featured.value.map((item) => item.field);
  pinned.value = current.includes(field)
    ? current.filter((item) => item !== field)
    : [...current, field].slice(-3);
}
const signed = (value: number) =>
  (value > 0 ? "+" : "") + formatValue(value, 3);
</script>
<template>
  <section class="dashboard-panel dashboard-inset measurement-overview">
    <header class="overview-heading">
      <h2>Overview</h2>
      <button
        type="button"
        class="weight-link"
        @click="configuring = !configuring"
      >
        {{ configuring ? "Done" : "Customize" }}
      </button>
    </header>
    <p class="muted">
      {{
        lastSession
          ? "Last session · " + formatDay(lastSession)
          : "No measurements recorded yet."
      }}
    </p>
    <div v-if="configuring" class="overview-pins">
      <label v-for="item in available" :key="item.field"
        ><input
          type="checkbox"
          :checked="featured.some((value) => value.field === item.field)"
          @change="toggle(item.field)"
        />{{ fieldLabel(item.field) }}</label
      >
    </div>
    <div class="overview-metrics">
      <button
        v-for="item in featured"
        :key="item.field"
        class="overview-metric"
        type="button"
        @click="emit('select', item.field)"
      >
        <span>{{ fieldLabel(item.field) }}</span><strong
          >{{ formatValue(item.latest!.value) }}
          {{ fieldUnit(item.field) }}</strong
        >
        <small
          >{{ formatDay(item.latest!.day)
          }}<template v-if="item.delta !== null">
            · {{ signed(item.delta) }} {{ fieldUnit(item.field) }}</template
          ></small
        >
      </button>
    </div>
    <div v-if="readyRatios.length" class="overview-metrics overview-ratios">
      <button
        v-for="item in readyRatios"
        :key="item.label"
        class="overview-metric"
        type="button"
        @click="emit('select', 'ratio:' + item.label)"
      >
        <span>{{ item.label }}</span><strong>{{
          formatValue(item.reading!.value, 3)
        }}</strong>
        <small :title="item.reading!.detail">{{
          formatDay(item.reading!.date)
        }}</small>
      </button>
    </div>
    <p v-if="lastSession && missingRatios.length" class="measurement-missing">
      Not enough measurements for {{ missingRatios.join(", ") }}
    </p>
    <div class="actions overview-actions">
      <button
        type="button"
        class="weight-primary"
        @click="emit('start', 'guided')"
      >
        Start guided session
      </button>
      <button type="button" @click="emit('start', 'quick')">Quick entry</button>
    </div>
  </section>
  <section
    v-if="others.length || unmeasured.length"
    class="dashboard-panel dashboard-inset"
  >
    <h2>{{ featured.length ? "Other measurements" : "Measurements" }}</h2>
    <div v-if="others.length" class="latest-header">
      <span>Measurement</span><span>Latest</span><span>Δ Previous</span>
    </div>
    <button
      v-for="item in others"
      :key="item.field"
      type="button"
      class="latest-row"
      :aria-pressed="metric === item.field"
      @click="emit('select', item.field)"
    >
      <span
        >{{ fieldLabel(item.field)
        }}<small>{{ formatDay(item.latest!.day) }}</small></span
      >
      <strong>{{
        formatValue(item.latest!.value) + " " + fieldUnit(item.field)
      }}</strong>
      <span>{{
        item.delta === null
          ? "—"
          : signed(item.delta) + " " + fieldUnit(item.field)
      }}</span>
    </button>
    <p v-if="unmeasured.length" class="measurement-missing">
      Not measured yet: {{ unmeasured.join(", ") }}
    </p>
  </section>
</template>
<style scoped>
.overview-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
}
.overview-heading button {
  min-height: 44px;
}
.overview-heading h2 {
  margin: 0;
}
.overview-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
  gap: 0.65rem;
}
.overview-metric {
  display: grid;
  gap: 0.3rem;
  text-align: left;
  background: transparent;
  border: 0;
  padding: 0.45rem 0;
  min-width: 0;
}
.overview-metric span,
.overview-metric small {
  color: var(--muted);
  font-size: 0.82rem;
}
.overview-metric strong {
  font-size: clamp(1.2rem, 2.4vw, 1.8rem);
  font-variant-numeric: tabular-nums;
}
.overview-ratios {
  border-top: 1px solid var(--line);
  padding-top: 0.6rem;
}
.overview-ratios strong {
  font-size: 1.15rem;
}
.account-page .measurement-missing {
  margin: 10px 0;
  color: var(--muted);
  font-size: 0.82rem;
}
.overview-actions {
  border-top: 1px solid var(--line);
  padding-top: 0.75rem;
  flex-wrap: wrap;
}
.overview-pins {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.overview-pins label {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}
.overview-pins input {
  width: auto;
  min-height: 0;
}
.latest-header,
.latest-row {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  text-align: left;
  gap: 0.4rem;
  width: 100%;
}
.latest-header {
  color: var(--muted);
  font-size: 0.78rem;
  padding: 0.5rem 0.3rem;
}
.latest-row {
  border: 0;
  border-top: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
  padding: 0.65rem 0.3rem;
  font-variant-numeric: tabular-nums;
}
.latest-row[aria-pressed="true"] {
  color: var(--accent);
}
.latest-row small {
  display: block;
  font-size: 0.75rem;
  color: var(--muted);
}
.latest-header > :not(:first-child),
.latest-row > :not(:first-child) {
  text-align: right;
}
</style>
