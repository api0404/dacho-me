<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import DecimalField from "../../shared/DecimalField.vue";
import { errorMessage } from "../../shared/errorMessage";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import {
  planAmount,
  suggestRequest,
  type Plan,
  type PlanOptions,
  type Suggestions,
} from "./plans";
import { fmt, kcal, type Food } from "./types";

/** “What should I eat?”: up to three plans for what is left of today. */
const props = defineProps<{
  foods: ReadonlyMap<string, Food>;
  /** Changes when something was logged, so that the plans are out of date. */
  state: string;
}>();
const emit = defineEmits<{ open: [plan: Plan, target: PlanTarget] }>();
type PlanTarget = Suggestions["target"];
const options = defineModel<PlanOptions>("options", { required: true });
const change = (value: Partial<PlanOptions>) =>
  (options.value = { ...options.value, ...value });

const result = ref<Suggestions>();
const loading = ref(false);
const error = ref("");
const showOptions = ref(false);
let version = 0;
async function load() {
  const current = ++version;
  loading.value = true;
  try {
    const suggestions = await apiJson<Suggestions>("/nutrition/plans/suggest", {
      method: "POST",
      body: JSON.stringify(suggestRequest(options.value)),
    });
    if (current !== version) return;
    result.value = suggestions;
    error.value = "";
  } catch (cause) {
    if (current !== version) return;
    result.value = undefined;
    error.value = errorMessage(cause, "Could not suggest a meal.");
  } finally {
    if (current === version) loading.value = false;
  }
}
// A typed number changes with every digit.
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => JSON.stringify([suggestRequest(options.value), props.state]),
  () => {
    clearTimeout(timer);
    timer = setTimeout(load, 250);
  },
);
void load();
onBeforeUnmount(() => {
  ++version;
  clearTimeout(timer);
});

const changed = computed(() => {
  const { mealsLeft, plannedKcal, target, effort } = options.value;
  return [
    ...(target
      ? ["Own target"]
      : [
          ...(mealsLeft > 1 ? [mealsLeft + " meals to come"] : []),
          ...(plannedKcal ? [kcal(plannedKcal) + " kcal planned later"] : []),
        ]),
    ...(effort === "quick"
      ? ["Quick only"]
      : effort === "normal"
        ? ["Not elaborate"]
        : []),
  ].join(" · ");
});
const amounts = (plan: Plan, snack: boolean) =>
  plan.items
    .filter((item) => item.snack === snack && item.quantity)
    .map((item) => item.name + " " + planAmount(item))
    .join(", ");
</script>
<template>
  <section
    class="nutrition-panel dashboard-panel suggestions"
    aria-labelledby="suggestions-heading"
  >
    <header class="dashboard-panel-header">
      <SectionHeading
        heading-id="suggestions-heading"
        title="What should I eat?"
      >
        <button
          type="button"
          :aria-expanded="showOptions"
          aria-controls="suggestion-options"
          @click="showOptions = !showOptions"
        >
          Options
        </button>
      </SectionHeading>
      <p v-if="changed">
        <template v-if="result"
          >For {{ kcal(result.target.kcal) }} kcal · </template
        >{{ changed }}
      </p>
      <div v-show="showOptions" id="suggestion-options">
        <label
          >Meals still to come<select
            :value="options.mealsLeft"
            :disabled="!!options.target"
            @change="
              change({
                mealsLeft: Number(($event.target as HTMLSelectElement).value),
              })
            "
          >
            <option :value="1">1 (this one)</option>
            <option v-for="count in [2, 3, 4, 5]" :key="count" :value="count">
              {{ count }}
            </option>
          </select></label
        >
        <label
          >Planned for later (kcal)<DecimalField
            :model-value="options.plannedKcal"
            min="0"
            max="20000"
            :disabled="!!options.target"
            @update:model-value="change({ plannedKcal: $event })"
        /></label>
        <label
          >Own target (kcal)<DecimalField
            :model-value="options.target"
            min="1"
            max="20000"
            @update:model-value="change({ target: $event })"
        /></label>
        <label
          >Effort<select
            :value="options.effort"
            @change="
              change({
                effort: ($event.target as HTMLSelectElement)
                  .value as PlanOptions['effort'],
              })
            "
          >
            <option value="">Any</option>
            <option value="normal">Not elaborate</option>
            <option value="quick">Quick only</option>
          </select></label
        >
      </div>
      <p v-if="options.excluded.length" class="suggestions-excluded">
        <span
          >Not available today:
          {{
            options.excluded
              .map((id) => foods.get(id)?.name ?? "a food")
              .join(", ")
          }}</span
        >
        <button type="button" @click="change({ excluded: [] })">Reset</button>
      </p>
    </header>
    <InlineNotice v-if="error" class="dashboard-inset" tone="error"
      >{{ error }}
      <button type="button" @click="load">Retry</button></InlineNotice
    >
    <LoadingSkeleton
      v-else-if="!result"
      class="dashboard-inset"
      label="Looking for meals…"
    />
    <p v-else-if="!result.plans.length" class="nutrition-panel-empty">
      <template v-if="result.note">{{ result.note }}</template>
      <template v-else-if="result.skipped.length || options.effort"
        >None of your meals is possible with these options.</template
      >
      <template v-else
        >Save foods you eat together as a meal and get suggestions here.
        <a href="/nutrition#meals">Open Meals</a></template
      >
    </p>
    <ul v-else :aria-busy="loading">
      <li
        v-for="plan in result.plans"
        :key="plan.meals.map((meal) => meal.mealId).join()"
      >
        <button
          type="button"
          class="food-row-name"
          @click="emit('open', plan, result.target)"
        >
          <strong>{{ plan.name }}</strong>
          <small
            ><b>{{ kcal(plan.totals.kcal) }} kcal</b> · P
            {{ fmt(plan.totals.protein, 0) }} · C
            {{ fmt(plan.totals.carbs, 0) }} · F
            {{ fmt(plan.totals.fat, 0) }}</small
          >
          <small v-if="amounts(plan, true)">+ {{ amounts(plan, true) }}</small>
          <small v-if="!plan.good" class="suggestions-misses">{{
            plan.misses.join(" · ")
          }}</small>
        </button>
      </li>
    </ul>
  </section>
</template>
<style scoped>
.suggestions > ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.suggestions li {
  border-top: 1px solid var(--line);
}
.nutrition-tracker .suggestions .food-row-name {
  width: 100%;
  padding-inline-end: var(--dashboard-panel-padding);
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
}
.suggestions .food-row-name:focus-visible {
  outline-offset: -2px;
}
@media (hover: hover) {
  .nutrition-tracker .suggestions .food-row-name:hover {
    background: var(--panel-hover);
  }
}
/* The second of two meals has to stay readable. */
.suggestions .food-row-name > strong {
  overflow: visible;
  overflow-wrap: anywhere;
  white-space: normal;
}
.suggestions .food-row-name b {
  color: var(--text);
  font-weight: 550;
}
.suggestions .food-row-name > .suggestions-misses {
  color: var(--warning);
}
.nutrition-tracker .suggestions header p {
  margin: 0;
  color: var(--muted);
  font-size: 0.88rem;
}
.suggestions-excluded {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.suggestions-excluded > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.suggestions-excluded > button {
  flex: none;
  min-height: 44px;
}
#suggestion-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: end;
  gap: 10px 14px;
}
#suggestion-options > label {
  min-width: 0;
}
.nutrition-tracker #suggestion-options :is(input, select) {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  font-size: 16px;
}
</style>
