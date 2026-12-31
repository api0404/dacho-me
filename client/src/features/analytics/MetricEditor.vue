<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import type { Expression, Metric, Operation, Filters } from "./model";
const props = defineProps<{
  modelValue: Expression;
  metrics: Metric[];
  label: string;
}>();
const emit = defineEmits<{ "update:modelValue": [Expression] }>();
const metric = computed(() =>
  props.metrics.find((m) => m.id === props.modelValue.metric),
);
const options = ref<
  Record<string, { value: string | number; label: string }[]>
>({});
const search = ref(""),
  error = ref(""),
  busy = ref(false);
let serial = 0;
function update(value: Partial<Expression>) {
  emit("update:modelValue", { ...props.modelValue, ...value });
}
function choose(id: string) {
  const m = props.metrics.find((m) => m.id === id);
  emit("update:modelValue", {
    metric: id,
    aggregation: m?.defaultAggregation,
    lagDays: 0,
  });
}
async function loadOptions() {
  const id = ++serial;
  options.value = {};
  error.value = "";
  if (!metric.value?.filters.length) return;
  busy.value = true;
  try {
    const p = new URLSearchParams({
      metric: metric.value.id,
      search: search.value,
    });
    const result = await apiJson<{ options: typeof options.value }>(
      "/analytics/options?" + p,
      { cache: "no-store" },
    );
    if (id === serial) options.value = result.options;
  } catch (e) {
    if (id === serial) error.value = errorMessage(e, "Options unavailable.");
  } finally {
    if (id === serial) busy.value = false;
  }
}
watch(
  () => props.modelValue.metric,
  () => {
    search.value = "";
    void loadOptions();
  },
  { immediate: true },
);
function filter(key: string, value: string) {
  const filters: Filters = { ...props.modelValue.filters };
  const converted = key === "studioId" && value ? Number(value) : value;
  if (value) (filters as Record<string, string | number>)[key] = converted;
  else delete (filters as Record<string, unknown>)[key];
  update({ filters });
}
const operationNames: Record<Operation, string> = {
  avg: "Average",
  sum: "Total",
  min: "Lowest",
  max: "Highest",
};
const filterNames: Record<string, string> = {
  exerciseVariantId: "Exercise variant",
  foodId: "Food",
  category: "Place category (optional)",
  studioId: "Studio",
};
</script>
<template>
  <fieldset class="analytics-metric">
    <legend>{{ label }}</legend>
    <label
      >Metric
      <select
        :aria-label="label + ' metric'"
        :value="modelValue.metric"
        @change="choose(($event.target as HTMLSelectElement).value)"
      >
        <option value="">Select a metric</option>
        <option v-for="m in metrics" :key="m.id" :value="m.id">
          {{ m.label }} · {{ m.source }}
        </option>
      </select>
    </label>
    <template v-if="metric">
      <p class="muted analytics-description">
        {{ metric.description }} · {{ metric.unit }}
      </p>
      <label
        >Summarize as
        <select
          :aria-label="label + ' aggregation'"
          :value="modelValue.aggregation ?? metric.defaultAggregation"
          @change="
            update({
              aggregation: ($event.target as HTMLSelectElement)
                .value as Operation,
            })
          "
        >
          <option
            v-for="op in metric.allowedAggregations"
            :key="op"
            :value="op"
          >
            {{ operationNames[op] }}
          </option>
        </select>
      </label>
      <template v-if="metric.filters.length">
        <div class="analytics-filter-search">
          <input
            v-model="search"
            type="search"
            :aria-label="label + ' filter search'"
            placeholder="Search filter options"
            @keydown.enter.prevent="loadOptions"
          />
          <button type="button" :disabled="busy" @click="loadOptions">
            Search
          </button>
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
        <label v-for="key in metric.filters" :key="key"
          >{{ filterNames[key] ?? key }}
          <select
            :aria-label="label + ' ' + (filterNames[key] ?? key)"
            :value="modelValue.filters?.[key as keyof Filters] ?? ''"
            @change="filter(key, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">
              {{ key === "category" ? "All categories" : "Select…" }}
            </option>
            <option
              v-if="
                modelValue.filters?.[key as keyof Filters] &&
                !options[key]?.some(
                  (o) =>
                    String(o.value) ===
                    String(modelValue.filters?.[key as keyof Filters]),
                )
              "
              :value="modelValue.filters?.[key as keyof Filters]"
            >
              {{ modelValue.filters?.[key as keyof Filters] }}
            </option>
            <option
              v-for="o in options[key] ?? []"
              :key="o.value"
              :value="o.value"
            >
              {{ o.label }}
            </option>
          </select>
        </label>
      </template>
      <div v-if="metric.supportsRolling" class="analytics-two">
        <label
          >Rolling window (days)
          <input
            :aria-label="label + ' window days'"
            type="number"
            min="0"
            max="90"
            :value="modelValue.window?.days ?? 0"
            @change="
              update({
                window:
                  Number(($event.target as HTMLInputElement).value) > 0
                    ? {
                        days: Number(($event.target as HTMLInputElement).value),
                        excludeCurrent:
                          modelValue.window?.excludeCurrent ?? true,
                      }
                    : undefined,
              })
            "
          />
        </label>
        <label
          >Shift back (days)
          <input
            :aria-label="label + ' lag days'"
            type="number"
            min="-90"
            max="90"
            :value="modelValue.lagDays ?? 0"
            @change="
              update({
                lagDays: Number(($event.target as HTMLInputElement).value),
              })
            "
          />
        </label>
      </div>
      <label v-if="modelValue.window" class="analytics-check"
        ><input
          type="checkbox"
          :checked="modelValue.window.excludeCurrent"
          @change="
            update({
              window: {
                days: modelValue.window!.days,
                excludeCurrent: ($event.target as HTMLInputElement).checked,
              },
            })
          "
        />
        Leave out the day itself</label
      >
      <p v-if="metric.supportsLag" class="muted analytics-description">
        A rolling window of 0 uses only the day itself. A shift of 7 uses the
        value from 7 days earlier.
      </p>
    </template>
  </fieldset>
</template>
