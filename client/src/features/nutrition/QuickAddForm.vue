<script setup lang="ts">
import { computed, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import TimePicker from "../../shared/TimePicker.vue";
import FoodAmount from "./FoodAmount.vue";
import {
  amountText,
  loggedQuantity,
  unusualAmount,
  type AddDetails,
  type Amount,
} from "./log-amount";
import { today, type Food } from "./types";

/** Amount, time and estimate of one opened food in Quick add. */
const props = defineProps<{
  food: Food;
  usual?: Amount;
  day: string;
  eaten?: number | null;
  goal?: number | null;
  pending: boolean;
  ready: boolean;
  /** Logs a food and says whether that worked. */
  add: (food: Food, amount: Amount, details?: AddDetails) => Promise<boolean>;
}>();
const emit = defineEmits<{ logged: [] }>();
const amount = ref<Amount | undefined>(props.usual),
  time = ref(""),
  estimated = ref(false);
/* The size of a piece is an average, so counting pieces is an estimate too. */
const uncertain = computed(
  () => estimated.value || amount.value?.unit === "piece",
);
const quantity = computed(() => loggedQuantity(props.food, amount.value));
const unusual = computed(
  () => quantity.value !== null && !!unusualAmount(props.food, quantity.value),
);
async function submit() {
  if (!amount.value || quantity.value === null) return;
  const done = await props.add(props.food, amount.value, {
    ...(time.value && { time: time.value }),
    ...(estimated.value && { estimated: true }),
  });
  if (done) emit("logged");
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
  <form
    class="quick-food-form"
    :aria-label="'Log ' + food.name"
    @submit.prevent="submit"
  >
    <FoodAmount
      v-model="amount"
      :food="food"
      :eaten="eaten"
      :goal="goal"
      :estimated="uncertain"
      :disabled="pending"
    />
    <div class="quick-food-options">
      <div class="quick-food-time" :class="{ 'is-set': time }">
        <AppIcon name="clock" :size="18" />
        <span aria-hidden="true">{{
          time ? "Eaten " + time : day === today() ? "Eaten now" : "Eaten at"
        }}</span>
        <TimePicker
          v-model="time"
          label="Eaten at (optional)"
          :disabled="pending"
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
        :disabled="pending || amount?.unit === 'piece'"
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
      :disabled="quantity === null || pending || !ready"
    >
      {{ pending ? "Logging…" : unusual ? "Log anyway" : "Log" }}
    </button>
  </form>
</template>
<style scoped>
form.quick-food-form {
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
</style>
