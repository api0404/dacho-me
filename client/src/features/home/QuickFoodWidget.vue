<script setup lang="ts">
import { computed, ref, watch } from "vue";
import WidgetCard from "./WidgetCard.vue";
import FoodAmount from "../nutrition/FoodAmount.vue";
import WidgetAction from "./WidgetAction.vue";
import WidgetState from "./WidgetState.vue";
import { ApiError, apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import { pendingBooking, confirmBooking } from "../../shared/pendingBooking";
import {
  amountText,
  entryRequest,
  fullAmount,
  loggedQuantity,
  unusualAmount,
  type Amount,
} from "../nutrition/log-amount";
import type { QuickFoodChoice } from "./layout";
import type { Food, Entry } from "../nutrition/types";
import { undoEntry } from "../palette/undo";
import { firstAmount } from "../nutrition/amount-scale";
import { chosenFoods, shortFoodName } from "./quickFood";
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
  busy = ref(false),
  failure = ref("");
const food = computed(
  () => shortcuts.value.find((item) => item.food.id === selection.value)?.food,
);
const quantity = computed(() =>
  food.value ? loggedQuantity(food.value, choice.value) : null,
);
const warning = computed(() =>
  food.value && quantity.value !== null
    ? unusualAmount(food.value, quantity.value)
    : undefined,
);
function close() {
  selection.value = "";
  choice.value = undefined;
}
/** Opens the amount below the shortcuts. A second tap closes it again. */
function toggle(id: string, amount: Amount | undefined, event: Event) {
  if (selection.value === id) return close();
  (event.currentTarget as HTMLElement).scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
  selection.value = id;
  choice.value = amount;
}
watch(choice, () => (failure.value = ""));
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
            <FoodAmount
              :key="food.id"
              v-model="choice"
              :food="food"
              :eaten="eaten"
              :goal="goal"
              :disabled="busy"
            />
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
