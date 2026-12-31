<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, nextTick, onMounted, ref } from "vue";
import DatePicker from "../../shared/DatePicker.vue";
import DecimalField from "../../shared/DecimalField.vue";
import TimePicker from "../../shared/TimePicker.vue";
import { apiJson } from "../../shared/api";
import {
  entryChange,
  fmt,
  loggable,
  mealTime,
  piecesOf,
  searchMatches,
  today,
  type Entry,
  type EntryDraft,
  type Food,
} from "./types";

const props = defineProps<{ entry: Entry; day: string; foods: Food[] }>();
const emit = defineEmits<{ saved: [day: string]; cancel: [] }>();
const pieces = piecesOf(props.entry);
const original: EntryDraft = {
  foodId: props.entry.foodId,
  amount: pieces ?? props.entry.quantity,
  inPieces: pieces !== null,
  day: props.day,
  time: mealTime(props.entry.consumedAt),
  estimated: props.entry.quantityStatus === "Geschätzt",
  notes: props.entry.notes,
  refresh: false,
};
const draft = ref<EntryDraft>({ ...original });
const form = ref<HTMLFormElement>();
const choosing = ref(false),
  query = ref(""),
  busy = ref(false),
  error = ref("");
const food = computed(() =>
  props.foods.find((item) => item.id === draft.value.foodId),
);
const replaced = computed(() => draft.value.foodId !== original.foodId);
const unit = computed(
  () => (replaced.value ? food.value?.unit : props.entry.unit) || "g",
);
const pieceSize = computed(() => food.value?.amountPerPiece ?? null);
const matches = computed(() =>
  props.foods
    .filter((item) => loggable(item) && searchMatches(item, query.value))
    .slice(0, 6),
);

onMounted(() =>
  form.value?.querySelector<HTMLInputElement>('[role="spinbutton"]')?.focus(),
);
async function choose(next: Food) {
  if (next.id !== draft.value.foodId) {
    draft.value.foodId = next.id;
    draft.value.inPieces = false;
    draft.value.refresh = false;
    draft.value.amount =
      next.id === original.foodId
        ? props.entry.quantity
        : (next.suggested ?? next.typical ?? 100);
  }
  choosing.value = false;
  query.value = "";
  await nextTick();
  form.value?.querySelector<HTMLInputElement>('[role="spinbutton"]')?.focus();
}
function setUnit(inPieces: boolean) {
  const size = pieceSize.value;
  if (!size || inPieces === draft.value.inPieces) return;
  if (draft.value.amount != null)
    draft.value.amount =
      Math.round(
        (inPieces ? draft.value.amount / size : draft.value.amount * size) *
          100,
      ) / 100;
  draft.value.inPieces = inPieces;
}
async function save() {
  const change = entryChange(original, draft.value);
  if (busy.value || !change) return emit("cancel");
  busy.value = true;
  error.value = "";
  try {
    await apiJson("/nutrition/entries/" + props.entry.id, {
      method: "PATCH",
      body: JSON.stringify({ ...change, revision: props.entry.revision }),
    });
    emit("saved", draft.value.day);
  } catch (cause) {
    error.value = errorMessage(cause, "Could not save this entry.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form ref="form" class="food-edit" @submit.prevent="save">
    <div class="entry-food">
      <span
        ><small>Food</small
        ><strong>{{ food?.name ?? entry.name }}</strong></span
      >
      <button
        type="button"
        :aria-expanded="choosing"
        @click="choosing = !choosing"
      >
        {{ choosing ? "Keep" : "Change food" }}
      </button>
    </div>
    <template v-if="choosing">
      <label
        >Search your foods<input
          v-model="query"
          type="search"
          maxlength="120"
          placeholder="Food or brand"
      /></label>
      <ul class="entry-food-options" aria-label="Matching foods">
        <li v-for="item in matches" :key="item.id">
          <button type="button" @click="choose(item)">
            <span>{{ item.name }}</span><small v-if="item.brand">{{
              item.brand
            }}</small>
          </button>
        </li>
        <li v-if="!matches.length"><small>No matching foods.</small></li>
      </ul>
    </template>
    <div class="nutrient-inputs">
      <label
        >{{ draft.inPieces ? "Pieces" : `Quantity (${unit})`
        }}<DecimalField
          :key="String(draft.inPieces)"
          v-model="draft.amount"
          min="0.01"
          :max="draft.inPieces ? 1000 : 100000"
          required
      /></label>
      <label v-if="pieceSize || draft.inPieces"
        >Counted in<select
          :value="draft.inPieces ? 'pieces' : 'base'"
          @change="
            setUnit(($event.target as HTMLSelectElement).value === 'pieces')
          "
        >
          <option value="pieces" :disabled="!pieceSize">
            Pieces{{ pieceSize ? ` of ${fmt(pieceSize)} ${unit}` : "" }}
          </option>
          <option value="base" :disabled="!pieceSize">
            {{ unit === "ml" ? "Milliliters" : "Grams" }}
          </option>
        </select></label
      >
    </div>
    <label class="check"
      ><input v-model="draft.estimated" type="checkbox" />Amount is
      estimated</label
    >
    <div class="nutrient-inputs">
      <label
        >Day<DatePicker v-model="draft.day" label="Day" :max="today()"
      /></label>
      <label
        >Eaten at<TimePicker v-model="draft.time" label="Eaten at"
      /></label>
    </div>
    <label>Note<input v-model="draft.notes" maxlength="800" /></label>
    <label v-if="!replaced && food && loggable(food)" class="check"
      ><input v-model="draft.refresh" type="checkbox" />Use the food’s current
      nutrition values</label
    >
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="actions">
      <button type="submit" :disabled="busy">
        {{ busy ? "Saving…" : "Save entry" }}</button><button
        type="button"
        :disabled="busy"
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </div>
  </form>
</template>

<style scoped>
.entry-food {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.entry-food > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.entry-food small,
.entry-food-options small {
  display: block;
  color: var(--muted);
}
.entry-food-options {
  list-style: none;
  margin: 0;
  padding: 0;
}
.entry-food-options button {
  width: 100%;
  min-height: 44px;
  text-align: start;
  border: 0;
}
.entry-food-options li + li {
  border-top: 1px solid var(--line);
}
</style>
