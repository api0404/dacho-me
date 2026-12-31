<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import { formatNumber } from "../../shared/format";
import { mobile } from "../../shared/mobile/runtime";
import FoodDiscovery from "./FoodDiscovery.vue";
import QuickAddForm from "./QuickAddForm.vue";
import { firstAmount } from "./amount-scale";
import {
  amountText,
  baseAmount,
  caloriesOf,
  loggedQuantity,
  type AddDetails,
  type Amount,
} from "./log-amount";
import type { Meal } from "./meals";
import { normalizeSearch } from "../../shared/searchText";
import { kcal, loggable, searchMatches, type Food } from "./types";

const props = defineProps<{
  foods: Food[];
  /** Found by name and opened with their saved amounts. */
  meals: Meal[];
  catalogLoaded: boolean;
  loading: boolean;
  /** False while the day is unknown, because nothing can be logged to it. */
  ready: boolean;
  day: string;
  eaten?: number | null;
  goal?: number | null;
  pending: ReadonlySet<string>;
  failure?: { foodId: string; text: string };
  /** Logs a food and says whether that worked. */
  add: (food: Food, amount: Amount, details?: AddDetails) => Promise<boolean>;
}>();
const emit = defineEmits<{
  discovered: [food: Food, amount: number | null, date?: string];
  custom: [];
  meal: [meal: Meal];
}>();
const search = defineModel<string>("search", { required: true });
/** The foods whose amount is being set. */
const open = defineModel<string[]>("open", { required: true });

const matching = computed(() =>
  props.foods.filter(
    (food) => loggable(food) && searchMatches(food, search.value),
  ),
);
const matchingMeals = computed(() => {
  const terms = normalizeSearch(search.value).split(" ").filter(Boolean);
  return terms.length
    ? props.meals
        .filter((meal) => {
          const name = normalizeSearch(meal.name);
          return meal.totals && terms.every((term) => name.includes(term));
        })
        .slice(0, 5)
    : [];
});
const rows = computed(() =>
  matching.value
    .slice(0, search.value.trim() ? (mobile.value ? 20 : undefined) : 6)
    .map((food) => {
      const usual = firstAmount(food);
      const quantity = loggedQuantity(food, usual);
      return {
        food,
        usual: quantity === null ? undefined : usual,
        /** "1 piece · 107 kcal", or what 100 g have when no amount is known. */
        summary:
          usual && quantity !== null
            ? amountText(usual, food) +
              " · " +
              kcal(caloriesOf(food, quantity)) +
              " kcal"
            : per100(food),
      };
    }),
);
const per100 = (food: Food) =>
  `${kcal(food.macros.kcal)} kcal per 100 ${food.unit}`;
const dayText = computed(() =>
  props.goal
    ? `${formatNumber(props.eaten ?? 0, 0)} of ${formatNumber(props.goal, 0)} kcal`
    : "",
);

const list = ref<HTMLElement>();
watch(search, () => {
  if (list.value) list.value.scrollTop = 0;
});
const isOpen = (food: Food) => open.value.includes(food.id);
/** The list has room for its rows, so it does not scroll and can grow in place. */
const grows = ref(false);
watch(
  open,
  (now, before) => {
    const box = list.value;
    if (now.length && !before?.length)
      grows.value = !box || box.scrollHeight <= box.clientHeight + 1;
  },
  { flush: "pre" },
);
/**
 * Other foods stay open: closing one above would pull the tapped row away from
 * the finger.
 */
function toggle(food: Food) {
  if (isOpen(food)) close(food);
  else open.value = [...open.value, food.id];
}
const close = (food: Food) =>
  (open.value = open.value.filter((id) => id !== food.id));
watch(
  () => props.day,
  () => (open.value = []),
);
/** One tap logs the usual amount. Without one, the amount has to be set first. */
function quick(food: Food, usual?: Amount) {
  if (usual) void props.add(food, usual);
  else toggle(food);
}
</script>
<template>
  <section
    class="nutrition-panel dashboard-panel quick-add"
    aria-labelledby="quick-heading"
  >
    <header class="dashboard-panel-header">
      <SectionHeading heading-id="quick-heading" title="Quick add">
        <span
          v-if="search.trim() && catalogLoaded"
          class="nutrition-panel-meta"
          role="status"
        >
          {{ matching.length + matchingMeals.length }}
          {{ matching.length + matchingMeals.length === 1 ? "match" : "matches"
          }}<template v-if="matching.length > rows.length">
            · first {{ rows.length }}</template
          >
        </span>
        <span v-else-if="dayText" class="nutrition-panel-meta">{{
          dayText
        }}</span>
      </SectionHeading>
      <label
        ><span class="visually-hidden">Search foods to add</span
        ><input
          v-model="search"
          class="nutrition-search"
          type="search"
          placeholder="Food, brand, or barcode"
          maxlength="120"
      /></label>
    </header>
    <LoadingSkeleton
      v-if="loading && !catalogLoaded"
      class="dashboard-inset"
      label="Loading foods to add…"
    />
    <p
      v-else-if="catalogLoaded && !rows.length && !matchingMeals.length"
      class="nutrition-panel-empty"
    >
      No matching personal foods.
    </p>
    <div
      v-if="rows.length || matchingMeals.length"
      ref="list"
      class="nutrition-scroll quick-foods"
      :class="{ 'has-open': grows && open.length }"
      role="region"
      aria-label="Foods to add"
      tabindex="0"
    >
      <ul>
        <li v-for="meal in matchingMeals" :key="meal.id" class="quick-food">
          <div class="quick-food-row">
            <button
              type="button"
              class="food-row-name"
              :disabled="!ready"
              @click="emit('meal', meal)"
            >
              <strong>{{ meal.name }}</strong>
              <small>Meal · {{ kcal(meal.totals!.kcal) }} kcal</small>
            </button>
            <AppIcon class="quick-meal-open" name="right" :size="20" />
          </div>
        </li>
        <li
          v-for="{ food, usual, summary } in rows"
          :key="food.id"
          class="quick-food"
          :class="{ 'is-open': isOpen(food) }"
        >
          <div class="quick-food-row">
            <button
              type="button"
              class="food-row-name"
              :aria-expanded="isOpen(food)"
              @click="toggle(food)"
            >
              <strong>{{ food.name }}</strong>
              <small>{{ isOpen(food) ? per100(food) : summary }}</small>
            </button>
            <button
              v-if="isOpen(food)"
              type="button"
              class="quick-food-close"
              :aria-label="'Close ' + food.name"
              @click="toggle(food)"
            >
              <AppIcon name="collapse" :size="20" />
            </button>
            <button
              v-else
              type="button"
              class="quick-food-add dashboard-primary"
              :aria-label="
                usual
                  ? `Log ${amountText(usual, food)} ${food.name}`
                  : `Set the amount of ${food.name}`
              "
              :disabled="pending.has(food.id) || !ready"
              @click="quick(food, usual)"
            >
              <AppIcon
                :name="pending.has(food.id) ? 'loading' : 'add'"
                :class="{ 'icon-spinning': pending.has(food.id) }"
                :size="18"
              />
            </button>
          </div>
          <QuickAddForm
            v-if="isOpen(food)"
            :food="food"
            :usual="usual"
            :day="day"
            :eaten="eaten"
            :goal="goal"
            :pending="pending.has(food.id)"
            :ready="ready"
            :add="add"
            @logged="close(food)"
          />
          <p
            v-if="failure?.foodId === food.id"
            class="quick-food-failure"
            role="alert"
          >
            {{ failure.text }}
          </p>
        </li>
      </ul>
    </div>
    <FoodDiscovery
      :query="search"
      :day="day"
      :disabled="!ready || loading"
      @imported="(...values) => emit('discovered', ...values)"
      @custom="emit('custom')"
    />
  </section>
</template>
<style scoped>
.quick-foods > ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.quick-foods {
  scrollbar-gutter: auto;
}
.quick-foods.has-open {
  max-block-size: none;
}
.quick-food {
  border-top: 1px solid var(--line);
}
.quick-food.is-open {
  background: color-mix(in srgb, var(--text) 2%, var(--panel));
}
.quick-food-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-inline-end: var(--dashboard-panel-padding);
}
@media (hover: hover) {
  .quick-food:not(.is-open) .quick-food-row:hover {
    background: var(--panel-hover);
  }
}
.quick-meal-open {
  flex: none;
  margin-inline: 12px;
  color: var(--muted);
}
.is-open .food-row-name > strong {
  overflow-wrap: anywhere;
  white-space: normal;
}
.quick-add :is(.quick-food-add, .quick-food-close) {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 12px;
}
.quick-add .quick-food-close {
  border: 0;
  color: var(--muted);
}
.quick-food-failure {
  margin: 0;
  padding: 0 var(--dashboard-panel-padding) 12px;
  color: var(--danger);
  font-size: 0.88rem;
}
</style>
