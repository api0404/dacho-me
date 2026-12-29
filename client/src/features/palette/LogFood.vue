<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { ApiError, apiJson } from "../../shared/api";
import { calendarDay } from "../../shared/calendar";
import { decimalValue } from "../../shared/decimal";
import { formatCalories, formatDate, formatNumber } from "../../shared/format";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import { confirmBooking, pendingBooking } from "../../shared/pendingBooking";
import {
  amountText,
  baseAmount,
  caloriesOf,
  entryRequest,
  fullAmount,
  readAmount,
  unusualAmount,
  usualAmounts,
  type Amount,
} from "../nutrition/log-amount";
import type { Entry, Food } from "../nutrition/types";

const props = defineProps<{ food?: Food }>();
const emit = defineEmits<{ back: []; close: []; logged: [] }>();

const listId = useId();
const field = ref<HTMLInputElement>();
const sizeField = ref<HTMLInputElement>();
const button = ref<HTMLButtonElement>();
const check = ref<HTMLInputElement>();
const review = ref<HTMLElement>();
const text = ref("");
const active = ref(-1);
const choice = ref<Amount>();
const sizeText = ref("");
const accepted = ref(false);
const day = ref(calendarDay());
const busy = ref(false);
const error = ref("");
let session = 0;

watch(
  () => props.food,
  () => {
    session++;
    text.value = "";
    active.value = -1;
    choice.value = undefined;
    sizeText.value = "";
    busy.value = false;
    error.value = "";
  },
  { flush: "sync" },
);
// Called inside the tap that picks a food, so the phone keyboard stays open.
defineExpose({ focus: () => field.value?.focus({ preventScroll: true }) });

const usual = computed(() => (props.food ? usualAmounts(props.food) : []));
const reading = computed(() =>
  props.food ? readAmount(text.value, props.food) : { options: [] },
);
const options = computed(() => reading.value.options);
const askSize = computed(
  () =>
    choice.value?.unit === "piece" &&
    !!props.food &&
    !props.food.amountPerPiece,
);
const statedSize = computed(() => {
  const value = decimalValue(sizeText.value);
  return value && value >= 0.01 && value <= 100_000 ? value : null;
});
const quantity = computed(() => {
  if (!props.food || !choice.value) return null;
  const value = baseAmount(props.food, choice.value, statedSize.value);
  return value !== null && value >= 0.01 && value <= 100_000 ? value : null;
});
const warning = computed(() =>
  props.food && quantity.value !== null
    ? unusualAmount(props.food, quantity.value)
    : undefined,
);
watch(quantity, () => {
  accepted.value = false;
});
const ready = computed(
  () => quantity.value !== null && (!warning.value || accepted.value),
);
const same = (a?: Amount, b?: Amount) =>
  !!a && !!b && a.unit === b.unit && a.value === b.value;

function typed() {
  choice.value = undefined;
  error.value = "";
  // A bare number is pieces or grams. Only an unambiguous amount is preselected.
  active.value = options.value.length === 1 ? 0 : -1;
}
async function choose(amount: Amount, index = -1) {
  choice.value = amount;
  active.value = index;
  day.value = calendarDay();
  error.value = "";
  await nextTick();
  if (askSize.value) sizeField.value?.focus({ preventScroll: true });
  review.value?.scrollIntoView({ block: "nearest" });
}
function chip(amount: Amount) {
  text.value = "";
  void choose(amount);
}
/** Enter never logs from a text field. It leads to whatever is still missing. */
async function toConfirmation() {
  await nextTick();
  if (quantity.value === null) sizeField.value?.focus();
  else if (!ready.value) check.value?.focus();
  else button.value?.focus();
}
async function key(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "Enter") {
    event.preventDefault();
    if (event.repeat) return;
    const option = options.value[active.value];
    if (!choice.value && !option) return;
    if (!choice.value) await choose(option, active.value);
    await toConfirmation();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const count = options.value.length;
    if (!count) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    active.value =
      active.value < 0
        ? step > 0
          ? 0
          : count - 1
        : (active.value + step + count) % count;
    choice.value = undefined;
  }
}

async function undo(entry: Entry, name: string) {
  try {
    await apiJson(
      "/nutrition/entries/" +
        entry.id +
        "?revision=" +
        encodeURIComponent(entry.revision),
      { method: "DELETE" },
    );
  } catch (cause) {
    // It is already gone when only the answer of an earlier attempt got lost.
    if (!(cause instanceof ApiError && cause.status === 404)) {
      toast(
        cause instanceof ApiError
          ? cause.message
          : "Could not remove " + name + ". Check your connection.",
        "error",
        { label: "Retry", run: () => undo(entry, name) },
      );
      return;
    }
  }
  toast("Removed " + name + ".");
}
async function log() {
  const { food } = props,
    amount = choice.value,
    owner = appUser.value?.id;
  if (!food || !amount || !ready.value || busy.value || !owner) return;
  const current = session,
    label = fullAmount(amount, food, statedSize.value),
    values = entryRequest(food, amount, day.value, statedSize.value);
  busy.value = true;
  error.value = "";
  try {
    // The same booking ID for every retry, so a lost answer cannot log twice.
    const booking = await pendingBooking("nutrition", values, owner);
    const entry = await apiJson<Entry>("/nutrition/entries", {
      method: "POST",
      body: JSON.stringify({ ...values, bookingId: booking.id }),
    });
    if (!entry?.id || !entry.macros)
      throw new Error("The save could not be confirmed.");
    await confirmBooking(booking);
    if (appUser.value?.id !== owner) return;
    toast("Logged " + food.name + " · " + label + ".", "neutral", {
      label: "Undo",
      run: () => undo(entry, food.name),
    });
    if (current === session) emit("logged");
  } catch (cause) {
    if (current === session)
      error.value =
        (cause instanceof ApiError
          ? cause.message
          : "Could not confirm the save.") +
        " Trying again will not log it twice.";
  } finally {
    if (current === session) busy.value = false;
  }
}
</script>
<template>
  <form
    class="palette-panel palette-log"
    :aria-label="food ? 'Log ' + food.name : undefined"
    :aria-busy="busy || undefined"
    @submit.prevent="log"
  >
    <header class="palette-log-heading">
      <button type="button" aria-label="Back to search" @click="emit('back')">
        <AppIcon name="back" :size="22" />
      </button>
      <h2 v-if="food">
        <span>{{ food.name }}</span>
        <small>{{
          [
            food.brand,
            formatCalories(food.macros.kcal) + " kcal / 100 " + food.unit,
          ]
            .filter(Boolean)
            .join(" · ")
        }}</small>
      </h2>
      <button type="button" aria-label="Close search" @click="emit('close')">
        <AppIcon name="close" :size="20" />
      </button>
    </header>
    <div class="palette-field">
      <input
        ref="field"
        v-model="text"
        type="text"
        inputmode="decimal"
        role="combobox"
        aria-label="Amount"
        aria-autocomplete="list"
        :aria-expanded="options.length > 0"
        :aria-controls="listId"
        :aria-activedescendant="
          active >= 0 && options.length ? listId + '-' + active : undefined
        "
        :aria-describedby="reading.problem ? listId + '-problem' : undefined"
        :placeholder="'Amount in ' + (food?.unit ?? 'g') + ' or pieces'"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck="false"
        enterkeyhint="next"
        maxlength="20"
        @input="typed"
        @keydown="key"
      />
    </div>
    <div v-if="food" class="palette-results">
      <div
        v-if="usual.length && !text"
        class="palette-chips"
        role="group"
        aria-label="Usual amounts"
      >
        <button
          v-for="amount in usual"
          :key="amount.unit + amount.value"
          type="button"
          :aria-pressed="same(choice, amount)"
          @mousedown.prevent
          @click="chip(amount)"
        >
          {{ amountText(amount, food) }}
        </button>
      </div>
      <p
        v-if="reading.problem"
        :id="listId + '-problem'"
        class="palette-empty"
        role="status"
      >
        {{ reading.problem }}
      </p>
      <p
        v-else-if="options.length > 1 && !choice && active < 0"
        class="palette-heading"
        role="status"
      >
        Choose what you mean
      </p>
      <ul
        v-show="options.length"
        :id="listId"
        class="palette-list"
        role="listbox"
        aria-label="Meaning of this amount"
      >
        <li
          v-for="(amount, index) in options"
          :id="listId + '-' + index"
          :key="amount.unit + amount.value"
          role="option"
          :aria-selected="active === index"
          @mousedown.prevent
          @click="choose(amount, index)"
        >
          <span class="palette-label">{{ fullAmount(amount, food) }}</span>
          <span class="palette-detail">{{
            baseAmount(food, amount) === null
              ? "Weight per piece needed"
              : formatCalories(caloriesOf(food, baseAmount(food, amount)!)) +
                " kcal"
          }}</span>
        </li>
      </ul>
      <section
        v-if="choice"
        ref="review"
        class="palette-review"
        aria-label="Review"
      >
        <label v-if="askSize" class="palette-size"
          ><span
            >How much does one piece weigh?
            <small>Saved with this food, so you enter it once.</small></span
          ><span class="palette-size-input"
            ><input
              ref="sizeField"
              v-model="sizeText"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              enterkeyhint="next"
              maxlength="10"
              @keydown.enter.prevent="toConfirmation"
            />{{ food.unit }}</span
          ></label
        >
        <p v-if="quantity !== null" class="palette-summary" role="status">
          <strong>{{ food.name }}</strong><strong
            >{{ formatCalories(caloriesOf(food, quantity)) }} kcal</strong
          ><span
            >{{ fullAmount(choice, food, statedSize)
            }}{{ choice.unit === "piece" ? " · Estimated" : "" }}</span
          ><span>{{ formatDate(day) }}</span>
        </p>
        <label v-if="warning && quantity !== null" class="palette-warning"
          ><input ref="check" v-model="accepted" type="checkbox" /><span
            >{{ warning }} Yes, {{ formatNumber(quantity) }} {{ food.unit }} is
            right.</span
          ></label
        >
        <p v-if="error" class="palette-error" role="alert">{{ error }}</p>
        <button
          ref="button"
          type="submit"
          class="dashboard-primary"
          :disabled="!ready || busy"
          @mousedown.prevent
        >
          {{
            busy
              ? "Logging…"
              : (error ? "Try again: " : "Log ") + amountText(choice, food)
          }}
        </button>
      </section>
    </div>
  </form>
</template>
