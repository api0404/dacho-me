<script setup lang="ts">
import { computed, ref, toRaw, watch } from "vue";
import AmountScale from "./AmountScale.vue";
import { decimalValue } from "../../shared/decimal";
import { formatNumber } from "../../shared/format";
import { amountScale, otherUnit } from "./amount-scale";
import {
  caloriesOf,
  loggedQuantity,
  unusualAmount,
  type Amount,
} from "./log-amount";
import type { Food } from "./types";
/** Sets how much of one food to log. Key it by food: it starts with the amount it is given. */
const props = defineProps<{
  food: Food;
  /** Calories already logged on this day, and the daily goal. */
  eaten?: number | null;
  goal?: number | null;
  estimated?: boolean;
  disabled?: boolean;
}>();
const amount = defineModel<Amount>();
// Without grouping, so that editing "1.000" cannot turn it into one.
const plain = new Intl.NumberFormat(undefined, {
  useGrouping: false,
  maximumFractionDigits: 2,
});
const text = ref(""),
  /** Kept beside the amount, because an empty field has a unit too. */
  unit = ref<Amount["unit"]>("base");
let own: Amount | undefined;
function show(value?: Amount) {
  unit.value = value?.unit ?? "base";
  text.value = value ? plain.format(value.value) : "";
}
function set(value?: Amount) {
  own = value;
  amount.value = value;
}
show(amount.value);
// Not for what was typed here: "1," would lose its comma.
watch(amount, (value) => {
  if (toRaw(value) !== own) show(value);
});
function choose(value: Amount) {
  set(value);
  show(value);
}
function typed() {
  const value = decimalValue(text.value);
  set(value === null ? undefined : { unit: unit.value, value });
}
const quantity = computed(() => loggedQuantity(props.food, amount.value));
const warning = computed(() =>
  quantity.value === null
    ? undefined
    : unusualAmount(props.food, quantity.value),
);
// Depends on the unit only: a new scale for every amount would stop a swipe.
const scale = computed(() => amountScale(props.food, unit.value));
const calories = computed(() =>
  props.food.macros.kcal == null || quantity.value === null
    ? null
    : caloriesOf(props.food, quantity.value),
);
const share = computed(() =>
  props.goal && calories.value !== null
    ? (calories.value / props.goal) * 100
    : null,
);
const shareText = computed(() =>
  share.value === null
    ? ""
    : (share.value > 0 && share.value < 1
        ? "<1"
        : formatNumber(share.value, 0)) + "% of daily goal",
);
const eatenShare = computed(() =>
  props.goal ? Math.min(100, ((props.eaten ?? 0) / props.goal) * 100) : 0,
);
const macros = computed(() =>
  (["protein", "carbs", "fat"] as const).map((key) => {
    const per100 = props.food.macros[key];
    return {
      label: { protein: "Protein", carbs: "Carbs", fat: "Fat" }[key],
      value:
        per100 == null || quantity.value === null
          ? "—"
          : formatNumber((per100 * quantity.value) / 100) + " g",
    };
  }),
);
/** Arrow keys move one tick, like the scale does for a finger. */
function nudge(ticks: number) {
  const { step } = scale.value;
  const value = (amount.value?.value ?? 0) + ticks * step;
  choose({ unit: unit.value, value: Math.max(step, Number(value.toFixed(3))) });
}
function swapUnit() {
  const other = amount.value && otherUnit(props.food, amount.value);
  if (other) return choose(other);
  unit.value = unit.value === "base" ? "piece" : "base";
}
</script>
<template>
  <div class="food-amount">
    <div class="food-amount-number">
      <input
        v-model="text"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        maxlength="8"
        :style="{ '--digits': Math.max(1, text.length) }"
        :aria-label="
          'Amount (' + (unit === 'piece' ? 'pieces' : food.unit) + ')'
        "
        :disabled="disabled"
        @input="typed"
        @focus="($event.target as HTMLInputElement).select()"
        @keydown.up.prevent="nudge(1)"
        @keydown.down.prevent="nudge(-1)"
        @keydown.enter="warning && $event.preventDefault()"
      />
      <button
        v-if="food.amountPerPiece"
        type="button"
        :aria-label="unit === 'piece' ? 'Use ' + food.unit : 'Use pieces'"
        :disabled="disabled"
        @click="swapUnit"
      >
        {{ unit === "piece" ? "pcs" : food.unit }}
      </button>
      <span v-else>{{ food.unit }}</span>
    </div>
    <p class="food-amount-energy">
      <span
        >{{ estimated && calories !== null ? "~" : ""
        }}{{ calories === null ? "—" : formatNumber(calories, 0) }} kcal</span
      ><span v-if="shareText">{{ shareText }}</span>
    </p>
    <AmountScale
      :value="amount?.value ?? null"
      :scale="scale"
      :disabled="disabled"
      @change="choose({ unit, value: $event })"
    />
    <div
      v-if="goal"
      class="food-amount-day"
      role="img"
      :aria-label="
        formatNumber((eaten ?? 0) + (calories ?? 0), 0) +
        ' of ' +
        formatNumber(goal, 0) +
        ' kcal with this food'
      "
    >
      <i :style="{ width: eatenShare + '%' }" /><i
        :style="{ width: Math.min(100, share ?? 0) + '%' }"
      />
    </div>
    <p v-if="warning" class="food-amount-note" role="status">{{ warning }}</p>
    <p v-else class="food-amount-note">
      <span v-for="item in macros" :key="item.label"
        >{{ item.label }} {{ item.value }}</span
      >
    </p>
  </div>
</template>
<style>
.food-amount {
  container-type: inline-size;
  min-width: 0;
  text-align: center;
}
.food-amount p {
  margin: 0;
}
/* The number sits on the axis of the scale. The unit hangs beside it. */
.food-amount-number {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: baseline;
  gap: 4px;
}
/* Never below 16px, so it may skip the rule that keeps iOS from zooming in. */
.food-amount .food-amount-number.food-amount-number > input[type="text"] {
  grid-column: 2;
  box-sizing: content-box;
  width: calc(var(--digits) * 0.66em);
  max-width: none;
  min-height: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-size: clamp(2.2rem, 17cqi, 4rem);
  font-weight: 600;
  letter-spacing: -0.04em;
  line-height: 1.05;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.food-amount .food-amount-number > :is(button, span) {
  grid-column: 3;
  justify-self: start;
  padding: 0 4px;
  color: var(--muted);
  font-size: clamp(0.92rem, 5.4cqi, 1.25rem);
  font-weight: 500;
}
.food-amount .food-amount-number > button {
  min-width: 44px;
  min-height: 44px;
  border: 0;
  background: transparent;
  color: var(--accent-secondary);
  text-align: left;
}
.food-amount .food-amount-energy {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 2px 10px;
  margin: 4px 0 16px;
  font-size: 1rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
/* On the spans, because account pages mute every paragraph. */
.food-amount-energy > span {
  color: var(--text);
}
.food-amount-energy > span + span {
  color: var(--accent-secondary);
}
.food-amount-day {
  display: flex;
  gap: 2px;
  height: 4px;
  margin-top: 12px;
  overflow: hidden;
  border-radius: 2px;
  background: color-mix(in srgb, var(--text) 10%, var(--panel));
}
.food-amount-day > i {
  flex: none;
  background: var(--control);
}
.food-amount-day > i + i {
  background: var(--accent-secondary);
}
.food-amount .food-amount-note {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 2px 14px;
  min-height: 1.4em;
  margin-top: 12px;
  color: var(--muted);
  font-size: 0.88rem;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.food-amount .food-amount-note[role="status"] {
  color: var(--warning);
}
</style>
