<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import WidgetCard from "./WidgetCard.vue";
import WidgetStatGrid from "./WidgetStatGrid.vue";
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
  entryRequest,
  fullAmount,
  unusualAmount,
  usualAmounts,
  type Amount,
} from "../nutrition/log-amount";
import type { Food, Entry } from "../nutrition/types";
import { undoEntry } from "../palette/undo";
import { firstAmount, quickFoods, shortFoodName } from "./quickFood";
const props = defineProps<{
  day: string;
  foods?: Food[];
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ saved: []; retry: [] }>();
const formId = useId();
const shortcuts = computed(() =>
  quickFoods(props.foods ?? []).map((food) => ({
    food,
    name: shortFoodName(food.name, props.foods ?? []),
    amount: firstAmount(food),
  })),
);
const selection = ref(""),
  choice = ref<Amount>(),
  text = ref(""),
  accepted = ref(false),
  busy = ref(false),
  failure = ref("");
const food = computed(
  () => shortcuts.value.find((item) => item.food.id === selection.value)?.food,
);
const usual = computed(() => (food.value ? usualAmounts(food.value) : []));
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
const ready = computed(
  () => quantity.value !== null && (!warning.value || accepted.value),
);
watch(quantity, () => {
  accepted.value = false;
});
const preview = computed(() =>
  (["kcal", "protein", "carbs", "fat"] as const).map((key) => {
    const per100 = food.value?.macros[key];
    return {
      label: { kcal: "Energy", protein: "Protein", carbs: "Carbs", fat: "Fat" }[
        key
      ],
      value:
        per100 == null || quantity.value === null
          ? "—"
          : formatNumber(
              (per100 * quantity.value) / 100,
              key === "kcal" ? 0 : 1,
            ) + (key === "kcal" ? " kcal" : " g"),
    };
  }),
);
const same = (a?: Amount, b?: Amount) =>
  !!a && !!b && a.unit === b.unit && a.value === b.value;
function choose(amount?: Amount) {
  const base = food.value && amount ? baseAmount(food.value, amount) : null;
  choice.value = amount;
  text.value = base === null ? "" : String(base);
  failure.value = "";
}
function typed() {
  const value = decimalValue(text.value);
  choice.value = value === null ? undefined : { unit: "base", value };
  failure.value = "";
}
function close() {
  selection.value = "";
  choose();
}
/** Opens the amount below the shortcuts. A second tap closes it again. */
function toggle(id: string, amount?: Amount) {
  if (selection.value === id) return close();
  selection.value = id;
  choose(amount);
}
watch([() => appUser.value?.id, () => props.day], close);
async function save() {
  const selected = food.value,
    amount = choice.value,
    owner = appUser.value?.id,
    day = props.day;
  if (!selected || !amount || !ready.value || busy.value || !owner) return;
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
    :href="'/nutrition?date=' + day + '&action=quick-add#today'"
    class="home-quick-widget"
    :aria-busy="busy || loading || undefined"
    :refresh-error="
      shortcuts.length && error ? error + ' Showing loaded foods.' : undefined
    "
    :refresh-busy="loading"
    @retry="emit('retry')"
  >
    <form
      v-if="shortcuts.length"
      :id="formId"
      class="home-quick-form"
      @submit.prevent="save"
    >
      <div class="home-quick-foods" role="group" aria-label="Most used foods">
        <button
          v-for="item in shortcuts"
          :key="item.food.id"
          type="button"
          :aria-expanded="selection === item.food.id"
          :aria-label="
            item.food.name +
            (item.amount ? ', ' + amountText(item.amount, item.food) : '')
          "
          :title="item.food.name"
          :disabled="busy"
          @click="toggle(item.food.id, item.amount)"
        >
          <span>{{ item.name }}</span><small v-if="item.amount">{{
            amountText(item.amount, item.food)
          }}</small>
        </button>
        <a :href="'/nutrition?date=' + day + '&action=quick-add#today'"
          >All foods</a
        >
      </div>
      <section
        v-if="food"
        class="home-quick-review"
        :aria-label="'Log ' + food.name"
      >
        <p class="home-quick-name">{{ food.name }}</p>
        <div class="home-quick-amounts">
          <label
            ><input
              v-model="text"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              maxlength="10"
              :aria-label="'Amount (' + food.unit + ')'"
              :disabled="busy"
              @input="typed"
            /><span aria-hidden="true">{{ food.unit }}</span></label
          >
          <div
            v-if="usual.length > 1"
            class="home-quick-foods"
            role="group"
            aria-label="Usual amounts"
          >
            <button
              v-for="amount in usual"
              :key="amount.unit + amount.value"
              type="button"
              :aria-pressed="same(choice, amount)"
              :disabled="busy"
              @click="choose(amount)"
            >
              {{ amountText(amount, food) }}
            </button>
          </div>
        </div>
        <WidgetStatGrid
          :rows="preview"
          variant="preview"
          aria-label="Estimated portion macros"
        />
        <label v-if="warning" class="home-quick-warning"
          ><input v-model="accepted" type="checkbox" :disabled="busy" /><span
            >{{ warning }} Yes, {{ formatNumber(quantity!, 2) }}
            {{ food.unit }} is right.</span
          ></label
        >
      </section>
    </form>
    <WidgetState
      v-else
      :title="
        loading
          ? 'Loading foods…'
          : error
            ? 'Unable to load foods'
            : 'No foods yet'
      "
      :description="
        error || (!loading ? 'Foods you log often show up here.' : undefined)
      "
      :icon="error ? 'warning' : 'foodCapture'"
      :action="error ? 'Retry' : undefined"
      @action="emit('retry')"
    />
    <p v-if="failure" class="home-note" role="alert">{{ failure }}</p>
    <template v-if="food" #footer>
      <WidgetAction :disabled="busy" quiet @click="close">Cancel</WidgetAction>
      <WidgetAction
        type="submit"
        :form="formId"
        :disabled="!ready || busy"
        primary
        icon="add"
        >{{
          busy
            ? "Logging…"
            : choice && quantity !== null
              ? "Log " + amountText(choice, food)
              : "Log"
        }}</WidgetAction
      >
    </template>
  </WidgetCard>
</template>
