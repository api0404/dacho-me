<script setup lang="ts">
import { computed, ref, watch } from "vue";
import WidgetCard from "./WidgetCard.vue";
import AmountScale from "./AmountScale.vue";
import WidgetAction from "./WidgetAction.vue";
import WidgetState from "./WidgetState.vue";
import { ApiError, apiJson } from "../../shared/api";
import { decimalValue } from "../../shared/decimal";
import { formatNumber } from "../../shared/format";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import { pendingBooking, confirmBooking } from "../../shared/pendingBooking";
import {
  amountText,
  baseAmount,
  caloriesOf,
  entryRequest,
  fullAmount,
  unusualAmount,
  type Amount,
} from "../nutrition/log-amount";
import type { QuickFoodChoice } from "./layout";
import type { Food, Entry } from "../nutrition/types";
import { undoEntry } from "../palette/undo";
import {
  amountScale,
  chosenFoods,
  firstAmount,
  otherUnit,
  shortFoodName,
} from "./quickFood";
const props = defineProps<{
  day: string;
  foods?: Food[];
  choice?: QuickFoodChoice;
  /** Calories already logged on this day, and the daily goal. */
  eaten?: number | null;
  goal?: number | null;
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ saved: []; retry: [] }>();
const shortcuts = computed(() =>
  chosenFoods(props.foods ?? [], props.choice).map((food) => ({
    food,
    name: shortFoodName(food.name, props.foods ?? []),
    amount: firstAmount(food),
  })),
);
const fixed = computed(
  () => props.choice?.source === "fixed" && !!props.choice.foodIds?.length,
);
const selection = ref(""),
  choice = ref<Amount>(),
  text = ref(""),
  /** Kept beside the amount, because an empty field has a unit too. */
  unit = ref<Amount["unit"]>("base"),
  busy = ref(false),
  failure = ref("");
const food = computed(
  () => shortcuts.value.find((item) => item.food.id === selection.value)?.food,
);
const quantity = computed(() => {
  if (!food.value || !choice.value) return null;
  const value = baseAmount(food.value, choice.value);
  return value !== null && value >= 0.01 && value <= 100_000 ? value : null;
});
const warning = computed(() =>
  food.value && quantity.value !== null
    ? unusualAmount(food.value, quantity.value)
    : undefined,
);
// Depends on the unit only: a new scale for every amount would stop a swipe.
const scale = computed(() =>
  food.value ? amountScale(food.value, unit.value) : undefined,
);
const calories = computed(() =>
  food.value?.macros.kcal == null || quantity.value === null
    ? null
    : caloriesOf(food.value, quantity.value),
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
    const per100 = food.value?.macros[key];
    return {
      label: { protein: "Protein", carbs: "Carbs", fat: "Fat" }[key],
      value:
        per100 == null || quantity.value === null
          ? "—"
          : formatNumber((per100 * quantity.value) / 100) + " g",
    };
  }),
);
// Without grouping, so that editing "1.000" cannot turn it into one.
const plain = new Intl.NumberFormat(undefined, {
  useGrouping: false,
  maximumFractionDigits: 2,
});
function choose(amount?: Amount) {
  choice.value = amount;
  unit.value = amount?.unit ?? "base";
  text.value = amount ? plain.format(amount.value) : "";
  failure.value = "";
}
function typed() {
  const value = decimalValue(text.value);
  choice.value = value === null ? undefined : { unit: unit.value, value };
  failure.value = "";
}
/** Arrow keys move one tick, like the scale does for a finger. */
function nudge(ticks: number) {
  if (!scale.value) return;
  const { step } = scale.value;
  const value = (choice.value?.value ?? 0) + ticks * step;
  choose({ unit: unit.value, value: Math.max(step, Number(value.toFixed(3))) });
}
function swapUnit() {
  if (!food.value) return;
  const other = choice.value && otherUnit(food.value, choice.value);
  if (other) return choose(other);
  unit.value = unit.value === "base" ? "piece" : "base";
}
function close() {
  selection.value = "";
  choose();
}
/** Opens the amount below the shortcuts. A second tap closes it again. */
function toggle(id: string, amount: Amount | undefined, event: Event) {
  if (selection.value === id) return close();
  (event.currentTarget as HTMLElement).scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
  selection.value = id;
  choose(amount);
}
watch([() => appUser.value?.id, () => props.day], close);
async function save() {
  const selected = food.value,
    amount = choice.value,
    owner = appUser.value?.id,
    day = props.day;
  if (!selected || !amount || quantity.value === null || busy.value || !owner)
    return;
  const values = entryRequest(selected, amount, day);
  const current = () => appUser.value?.id === owner && props.day === day;
  busy.value = true;
  failure.value = "";
  try {
    // The same booking ID for every retry, so a lost answer cannot log twice.
    const booking = await pendingBooking("nutrition", values, owner);
    if (appUser.value?.id !== owner) return;
    const entry = await apiJson<Entry>("/nutrition/entries", {
      method: "POST",
      body: JSON.stringify({ ...values, bookingId: booking.id }),
    });
    if (!entry?.id || !entry.macros)
      throw new Error("The save could not be confirmed.");
    await confirmBooking(booking);
    if (appUser.value?.id !== owner) return;
    toast(
      "Logged " + selected.name + " · " + fullAmount(amount, selected) + ".",
      "neutral",
      {
        label: "Undo",
        run: () => undoEntry("/nutrition/entries", entry, selected.name),
      },
    );
    if (current()) close();
    emit("saved");
  } catch (cause) {
    if (current())
      failure.value =
        (cause instanceof ApiError
          ? cause.message
          : "Could not confirm the save.") +
        " Trying again will not log it twice.";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <WidgetCard
    title="Quick add food"
    icon="foodCapture"
    class="home-quick-widget"
    :aria-busy="busy || loading || undefined"
    :refresh-error="
      shortcuts.length && error ? error + ' Showing loaded foods.' : undefined
    "
    :refresh-busy="loading"
    @retry="emit('retry')"
  >
    <template #controls>
      <a
        class="home-quick-all"
        :href="'/nutrition?date=' + day + '&action=quick-add#today'"
        >All foods</a
      >
    </template>
    <form
      v-if="shortcuts.length"
      class="home-quick-form"
      @submit.prevent="save"
    >
      <div
        class="home-quick-foods"
        role="group"
        :aria-label="fixed ? 'Your foods' : 'Most used foods'"
      >
        <button
          v-for="item in shortcuts"
          :key="item.food.id"
          type="button"
          :aria-expanded="selection === item.food.id"
          :aria-label="item.food.name"
          :title="item.food.name"
          :disabled="busy"
          @click="toggle(item.food.id, item.amount, $event)"
        >
          {{ item.name }}
        </button>
      </div>
      <Transition name="home-quick">
        <section
          v-if="food"
          class="home-quick-review"
          :aria-label="'Log ' + food.name"
        >
          <div>
            <p class="home-quick-name">{{ food.name }}</p>
            <div class="home-quick-amount">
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
                :disabled="busy"
                @input="typed"
                @focus="($event.target as HTMLInputElement).select()"
                @keydown.up.prevent="nudge(1)"
                @keydown.down.prevent="nudge(-1)"
                @keydown.enter="warning && $event.preventDefault()"
              />
              <button
                v-if="food.amountPerPiece"
                type="button"
                :aria-label="
                  unit === 'piece' ? 'Use ' + food.unit : 'Use pieces'
                "
                :disabled="busy"
                @click="swapUnit"
              >
                {{ unit === "piece" ? "pcs" : food.unit }}
              </button>
              <span v-else>{{ food.unit }}</span>
            </div>
            <p class="home-quick-energy">
              <span
                >{{
                  calories === null ? "—" : formatNumber(calories, 0)
                }}
                kcal</span
              ><span v-if="shareText">{{ shareText }}</span>
            </p>
            <AmountScale
              v-if="scale"
              :value="choice?.value ?? null"
              :scale="scale"
              :disabled="busy"
              @change="choose({ unit, value: $event })"
            />
            <div
              v-if="goal"
              class="home-quick-day"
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
            <p v-if="warning" class="home-quick-note" role="status">
              {{ warning }}
            </p>
            <p v-else class="home-quick-note">
              <span v-for="item in macros" :key="item.label"
                >{{ item.label }} {{ item.value }}</span
              >
            </p>
            <WidgetAction
              type="submit"
              class="home-quick-log"
              :aria-label="
                (warning ? 'Log anyway' : 'Log') +
                (choice ? ', ' + amountText(choice, food) : '') +
                ' ' +
                food.name
              "
              :disabled="quantity === null || busy"
              primary
              >{{
                busy ? "Logging…" : warning ? "Log anyway" : "Log"
              }}</WidgetAction
            >
          </div>
        </section>
      </Transition>
    </form>
    <WidgetState
      v-else
      :title="
        loading
          ? 'Loading foods…'
          : error
            ? 'Unable to load foods'
            : fixed
              ? 'Foods not found'
              : 'No foods yet'
      "
      :description="
        error ||
        (loading
          ? undefined
          : fixed
            ? 'The foods in your list were deleted. Choose others in the widget settings.'
            : 'Foods you log often show up here.')
      "
      :icon="error ? 'warning' : 'foodCapture'"
      :action="error ? 'Retry' : undefined"
      @action="emit('retry')"
    />
    <p v-if="failure" class="home-note" role="alert">{{ failure }}</p>
  </WidgetCard>
</template>
