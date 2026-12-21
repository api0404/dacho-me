<script setup lang="ts">
import { useId } from "vue";
import WidgetCard from "./WidgetCard.vue";
import WidgetStatGrid from "./WidgetStatGrid.vue";
import WidgetAction from "./WidgetAction.vue";
import WidgetState from "./WidgetState.vue";
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { pendingBooking, confirmBooking } from "../../shared/pendingBooking";
import type { Food, Entry } from "../nutrition/types";
const props = defineProps<{
  day: string;
  foods?: Food[];
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ saved: []; retry: [] }>();
const formId = useId();
const favorite = computed(() =>
  (props.foods ?? [])
    .filter((f) => f.favorite && f.unit)
    .sort((a, b) => a.name.localeCompare(b.name)),
);
const selection = ref(""),
  quantity = ref<number | string>(""),
  busy = ref(false),
  message = ref(""),
  failure = ref("");
const food = computed(() =>
  favorite.value.find((f) => f.id === selection.value),
);
const preview = computed(() => {
  const f = food.value,
    amount = quantity.value;
  if (
    !f ||
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount <= 0
  )
    return [];
  return (["kcal", "protein", "carbs", "fat"] as const).map((key) => ({
    label: { kcal: "Energy", protein: "Protein", carbs: "Carbs", fat: "Fat" }[
      key
    ],
    value:
      f.macros[key] == null
        ? "—"
        : new Intl.NumberFormat(undefined, {
            maximumFractionDigits: key === "kcal" ? 0 : 1,
          }).format((f.macros[key]! * amount) / 100) +
          " " +
          (key === "kcal" ? "kcal" : "g"),
  }));
});
const valid = computed(
  () =>
    !!food.value &&
    typeof quantity.value === "number" &&
    Number.isFinite(quantity.value) &&
    quantity.value > 0,
);
watch(
  favorite,
  (items) => {
    if (!items.some((f) => f.id === selection.value))
      selection.value = items[0]?.id ?? "";
  },
  { immediate: true },
);
watch(
  selection,
  () => {
    quantity.value = food.value?.suggested ?? food.value?.typical ?? "";
    message.value = "";
    failure.value = "";
  },
  { immediate: true },
);
watch([() => appUser.value?.id, () => props.day], () => {
  message.value = "";
  failure.value = "";
});
async function save() {
  if (!valid.value || busy.value || !food.value || !appUser.value) return;
  const owner = appUser.value.id,
    day = props.day,
    selected = food.value,
    amount = Number(quantity.value);
  const values = { day, foodId: selected.id, quantity: amount };
  busy.value = true;
  failure.value = "";
  message.value = "";
  try {
    const booking = await pendingBooking("nutrition", values, owner);
    if (appUser.value?.id !== owner) return;
    const result = await apiJson<Entry>("/nutrition/entries", {
      method: "POST",
      body: JSON.stringify({ ...values, bookingId: booking.id }),
    });
    if (!result?.id || !result.macros)
      throw new Error("The save could not be confirmed.");
    await confirmBooking(booking);
    if (appUser.value?.id === owner) {
      if (props.day === day) message.value = "Added " + selected.name + ".";
      emit("saved");
    }
  } catch {
    if (appUser.value?.id === owner && props.day === day)
      failure.value = "Could not confirm save. Retry uses the same booking.";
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
      favorite.length && error
        ? error + ' Showing loaded favorites.'
        : undefined
    "
    :refresh-busy="loading"
    @retry="emit('retry')"
  >
    <form
      v-if="favorite.length"
      :id="formId"
      class="home-quick-form"
      @submit.prevent="save"
    >
      <div
        v-if="favorite.length > 1"
        class="home-quick-favorites"
        aria-label="Favorite food shortcuts"
      >
        <button
          v-for="f in favorite.slice(0, 3)"
          :key="f.id"
          type="button"
          :aria-pressed="selection === f.id"
          :disabled="busy"
          @click="selection = f.id"
        >
          {{ f.name }}
        </button>
      </div>
      <div class="home-quick-fields">
        <label
          >Favorite food<select v-model="selection" :disabled="busy">
            <option v-for="f in favorite" :key="f.id" :value="f.id">
              {{ f.name }}
            </option>
          </select></label
        >
        <label
          >Amount ({{ food?.unit ?? "g" }})<input
            v-model.number="quantity"
            type="number"
            min="0.01"
            step="any"
            inputmode="decimal"
            :disabled="busy"
            required
        /></label>
      </div>
      <WidgetStatGrid
        v-if="preview.length"
        :rows="preview"
        variant="preview"
        aria-label="Estimated portion macros"
      />
    </form>
    <WidgetState
      v-else
      :title="
        loading
          ? 'Loading favorites…'
          : error
            ? 'Unable to load favorites'
            : 'No favorites yet'
      "
      :description="
        error ||
        (!loading ? 'Mark foods as favorites in Nutrition.' : undefined)
      "
      :icon="error ? 'warning' : 'foodCapture'"
      :action="error ? 'Retry' : undefined"
      @action="emit('retry')"
    />
    <p v-if="failure" class="home-note" role="alert">{{ failure }}</p>
    <p v-if="message" class="home-note" role="status">{{ message }}</p>
    <template #footer>
      <WidgetAction :href="'/nutrition?date=' + day + '&action=quick-add#today'"
        >All foods</WidgetAction
      >
      <WidgetAction
        v-if="favorite.length"
        type="submit"
        :form="formId"
        :disabled="!valid || busy"
        primary
        icon="add"
        >Add food</WidgetAction
      >
    </template>
  </WidgetCard>
</template>
