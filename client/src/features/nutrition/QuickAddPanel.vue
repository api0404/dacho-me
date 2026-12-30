<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import TimePicker from "../../shared/TimePicker.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import { formatNumber } from "../../shared/format";
import { mobile } from "../../shared/mobile/runtime";
import FoodAmount from "./FoodAmount.vue";
import FoodDiscovery from "./FoodDiscovery.vue";
import { firstAmount } from "./amount-scale";
import {
  amountText,
  baseAmount,
  caloriesOf,
  loggedQuantity,
  unusualAmount,
  type Amount,
} from "./log-amount";
import { kcal, loggable, searchMatches, today, type Food } from "./types";

export type AddDetails = { time?: string; estimated?: boolean };
const props = defineProps<{
  foods: Food[];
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
}>();
const search = defineModel<string>("search", { required: true });
/** The food whose amount is being set. */
const open = defineModel<string>("open");

const matching = computed(() =>
  props.foods.filter(
    (food) => loggable(food) && searchMatches(food, search.value),
  ),
);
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

const amount = ref<Amount>(),
  time = ref(""),
  estimated = ref(false);
const opened = computed(() =>
  rows.value.find((row) => row.food.id === open.value),
);
/* The size of a piece is an average, so counting pieces is an estimate too. */
const uncertain = computed(
  () => estimated.value || amount.value?.unit === "piece",
);
const quantity = computed(() =>
  opened.value ? loggedQuantity(opened.value.food, amount.value) : null,
);
const unusual = computed(
  () =>
    !!opened.value &&
    quantity.value !== null &&
    !!unusualAmount(opened.value.food, quantity.value),
);
const list = ref<HTMLElement>();
watch(search, () => {
  if (list.value) list.value.scrollTop = 0;
});
watch(
  () => opened.value?.food.id,
  async (id) => {
    amount.value = opened.value?.usual;
    time.value = "";
    estimated.value = false;
    if (!id) return;
    await nextTick();
    list.value
      ?.querySelector(".quick-food.is-open")
      ?.scrollIntoView({ block: "nearest" });
  },
  { immediate: true },
);
watch(
  () => props.day,
  () => (open.value = undefined),
);
const toggle = (food: Food) =>
  (open.value = open.value === food.id ? undefined : food.id);
/** One tap logs the usual amount. Without one, the amount has to be set first. */
function quick(food: Food, usual?: Amount) {
  if (usual) void props.add(food, usual);
  else open.value = food.id;
}
async function submit(food: Food) {
  if (!amount.value || quantity.value === null) return;
  const done = await props.add(food, amount.value, {
    ...(time.value && { time: time.value }),
    ...(estimated.value && { estimated: true }),
  });
  if (done && open.value === food.id) open.value = undefined;
}
/** Without this, a mouse has to hit the small icon the browser draws. */
function pickTime(event: Event) {
  try {
    (event.currentTarget as HTMLInputElement).showPicker();
  } catch {
    // The browser opens its own picker, or the time is typed.
  }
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
          {{ matching.length }}
          {{ matching.length === 1 ? "match" : "matches"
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
    <p v-else-if="catalogLoaded && !rows.length" class="nutrition-panel-empty">
      No matching personal foods.
    </p>
    <div
      v-if="rows.length"
      ref="list"
      class="nutrition-scroll quick-foods"
      :class="{ 'has-open': opened }"
      role="region"
      aria-label="Foods to add"
      tabindex="0"
    >
      <ul>
        <li
          v-for="{ food, usual, summary } in rows"
          :key="food.id"
          class="quick-food"
          :class="{ 'is-open': open === food.id }"
        >
          <div class="quick-food-row">
            <button
              type="button"
              class="quick-food-name"
              :aria-expanded="open === food.id"
              @click="toggle(food)"
            >
              <strong>{{ food.name }}</strong>
              <small>{{ open === food.id ? per100(food) : summary }}</small>
            </button>
            <button
              v-if="open === food.id"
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
          <form
            v-if="open === food.id"
            class="quick-food-form"
            :aria-label="'Log ' + food.name"
            @submit.prevent="submit(food)"
          >
            <FoodAmount
              v-model="amount"
              :food="food"
              :eaten="eaten"
              :goal="goal"
              :estimated="uncertain"
              :disabled="pending.has(food.id)"
            />
            <div class="quick-food-options">
              <div class="quick-food-time" :class="{ 'is-set': time }">
                <AppIcon name="clock" :size="18" />
                <span aria-hidden="true">{{
                  time
                    ? "Eaten " + time
                    : day === today()
                      ? "Eaten now"
                      : "Eaten at"
                }}</span>
                <TimePicker
                  v-model="time"
                  label="Eaten at (optional)"
                  :disabled="pending.has(food.id)"
                  @click="pickTime"
                />
                <button
                  v-if="time"
                  type="button"
                  aria-label="Clear time"
                  @click="time = ''"
                >
                  <AppIcon name="close" :size="15" />
                </button>
              </div>
              <button
                type="button"
                :aria-pressed="uncertain"
                :disabled="pending.has(food.id) || amount?.unit === 'piece'"
                @click="estimated = !estimated"
              >
                <AppIcon name="approximate" :size="18" />Estimated
              </button>
            </div>
            <button
              type="submit"
              class="quick-food-log dashboard-primary"
              :aria-label="
                (unusual ? 'Log anyway' : 'Log') +
                (amount ? ', ' + amountText(amount, food) : '') +
                ' ' +
                food.name
              "
              :disabled="quantity === null || pending.has(food.id) || !ready"
            >
              {{
                pending.has(food.id)
                  ? "Logging…"
                  : unusual
                    ? "Log anyway"
                    : "Log"
              }}
            </button>
          </form>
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
.quick-add .quick-food-name {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  width: auto;
  min-width: 0;
  min-height: 60px;
  padding: 8px 0 8px var(--dashboard-panel-padding);
  border: 0;
  text-align: start;
}
.quick-add .quick-food-name:hover {
  background: transparent;
}
@media (hover: hover) {
  .quick-food:not(.is-open) .quick-food-row:hover {
    background: var(--panel-hover);
  }
}
.quick-food-name > strong {
  max-width: 100%;
  overflow: hidden;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.is-open .quick-food-name > strong {
  overflow-wrap: anywhere;
  white-space: normal;
}
.quick-food-name > small {
  margin: 0;
  color: var(--muted);
  font-size: 0.87rem;
  font-variant-numeric: tabular-nums;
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
.quick-add .quick-food-form {
  --amount-inset: var(--dashboard-panel-padding);
  display: block;
  max-width: none;
  padding: 0 var(--dashboard-panel-padding) 16px;
}
.quick-food-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 16px;
}
.quick-add .quick-food-options > :is(div, button) {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: color-mix(in srgb, var(--text) 6%, var(--panel));
  color: var(--text);
  font-size: 0.94rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.quick-add
  .quick-food-options
  > :is(.quick-food-time.is-set, [aria-pressed="true"]) {
  border-color: var(--accent-border);
  background: var(--accent-surface);
  color: var(--accent-secondary);
}
.quick-add .quick-food-options > .quick-food-time.is-set {
  padding-inline-end: 34px;
  white-space: nowrap;
}
@media (max-width: 380px) {
  .quick-food-time.is-set > .app-icon {
    display: none;
  }
}
.quick-add .quick-food-options > [aria-pressed="true"]:disabled {
  opacity: 1;
}
/* The native field lies invisibly on top, so one tap opens the picker. */
.quick-food-time > .date-filter {
  position: absolute;
  inset: 0;
  opacity: 0;
}
.quick-food-time :deep(input) {
  height: 100%;
  cursor: pointer;
}
.quick-food-time:focus-within {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.quick-add .quick-food-time > button {
  position: absolute;
  inset: 0 0 0 auto;
  display: grid;
  place-items: center;
  width: 40px;
  min-height: 0;
  padding: 0;
  border: 0;
  color: inherit;
}
.quick-add .quick-food-log {
  width: 100%;
  min-height: 50px;
  margin-top: 8px;
  border-radius: 12px;
  font-size: 1rem;
  font-weight: 600;
}
.quick-food-failure {
  margin: 0;
  padding: 0 var(--dashboard-panel-padding) 12px;
  color: var(--danger);
  font-size: 0.88rem;
}
</style>
