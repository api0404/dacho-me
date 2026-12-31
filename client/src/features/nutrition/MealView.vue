<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import DecimalField from "../../shared/DecimalField.vue";
import { errorMessage } from "../../shared/errorMessage";
import InlineNotice from "../../shared/InlineNotice.vue";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import {
  bookingFailure,
  confirmBooking,
  pendingBooking,
} from "../../shared/pendingBooking";
import { useAction } from "../../shared/useAction";
import { undoEntries } from "../palette/undo";
import {
  changeAmount,
  fitMessage,
  mealProblem,
  totalsOf,
  type Meal,
  type MealFit,
  type Values,
} from "./meals";
import { fmt, formatDay, kcal, today, type Entry } from "./types";

/** Fits one meal to what is left of the day, lets amounts be changed and logs it. */
const props = defineProps<{
  meal: Meal;
  day: string;
  /** What is left of the day, which can be negative. Null while unknown. */
  remaining: Values | null;
}>();
const emit = defineEmits<{ logged: []; edit: []; removed: [] }>();
const choices = [
  { value: 1, label: "All that is left" },
  { value: 0.75, label: "75% of what is left" },
  { value: 0.5, label: "50% of what is left" },
  { value: 0.25, label: "25% of what is left" },
  { value: 0, label: "As saved" },
];
const share = ref(1);
const saved = () => props.meal.items.map((item) => item.quantity);
const amounts = ref<(number | null)[]>(saved());
/** The ingredients whose amount was set by hand. */
const own = ref(new Set<number>());
const target = ref<Values>();
const fitting = ref(false);
const fitError = ref("");
const { busy, error, run } = useAction();
const problem = computed(() => mealProblem(props.meal));

let version = 0;
async function fit() {
  const current = ++version;
  own.value = new Set();
  fitError.value = "";
  fitting.value = false;
  if (!share.value || problem.value) {
    target.value = undefined;
    amounts.value = saved();
    return;
  }
  fitting.value = true;
  try {
    const result = await apiJson<MealFit>(
      "/nutrition/meals/" + props.meal.id + "/fit",
      {
        method: "POST",
        body: JSON.stringify({ day: props.day, share: share.value }),
      },
    );
    if (current !== version) return;
    target.value = result.target;
    amounts.value = result.items.map((item) => item.quantity);
  } catch (cause) {
    if (current !== version) return;
    target.value = undefined;
    amounts.value = saved();
    fitError.value =
      errorMessage(cause, "Could not fit this meal.") +
      " These are the saved amounts.";
  } finally {
    if (current === version) fitting.value = false;
  }
}
watch([share, () => props.meal.revision, () => props.day], fit, {
  immediate: true,
});
// Something else was logged meanwhile. Amounts set by hand stay.
watch(
  () => JSON.stringify(props.remaining),
  (_now, before) => {
    if (before !== "null" && !own.value.size && !busy.value) void fit();
  },
);

function change(position: number, value: number | null) {
  own.value = new Set([...own.value, position]);
  amounts.value = changeAmount(
    props.meal,
    amounts.value,
    own.value,
    position,
    value,
  );
}
const totals = computed(() => totalsOf(props.meal, amounts.value));
const message = computed(() =>
  target.value && !fitting.value
    ? fitMessage(props.meal, amounts.value, target.value)
    : "",
);
const rows = computed(() =>
  (
    [
      ["kcal", "Calories (kcal)"],
      ["protein", "Protein (g)"],
      ["carbs", "Carbs (g)"],
      ["fat", "Fat (g)"],
    ] as const
  ).map(([key, label]) => {
    const text = (value: number) => (key === "kcal" ? kcal(value) : fmt(value));
    const left = props.remaining && props.remaining[key] - totals.value[key];
    return {
      label,
      meal: text(totals.value[key]),
      target: target.value ? text(target.value[key]) : "—",
      left:
        left === null
          ? "—"
          : text(Math.abs(left)) === "0"
            ? "0"
            : left < 0
              ? text(-left) + " over"
              : text(left),
    };
  }),
);
const ready = computed(
  () =>
    !problem.value &&
    !fitting.value &&
    amounts.value.every((amount) => amount !== null) &&
    amounts.value.some((amount) => amount! > 0),
);

const log = () =>
  run(async () => {
    const owner = appUser.value?.id;
    const { meal, day } = props;
    const values = {
      day,
      items: meal.items.map((item, position) => ({
        position,
        foodId: item.foodId,
        unit: item.unit,
        quantity: amounts.value[position],
      })),
    };
    // The same request ID for every retry, so a lost answer cannot log twice.
    const booking = await pendingBooking(
      "nutrition-meal",
      { meal: meal.id, ...values },
      owner,
    );
    let entries: Entry[];
    try {
      ({ entries } = await apiJson<{ entries: Entry[] }>(
        "/nutrition/meals/" + meal.id + "/log",
        {
          method: "POST",
          body: JSON.stringify({ ...values, requestId: booking.id }),
        },
      ));
    } catch (cause) {
      throw new Error(bookingFailure(cause));
    }
    await confirmBooking(booking);
    if (appUser.value?.id !== owner) return;
    toast(
      "Logged " +
        meal.name +
        " · " +
        kcal(entries.reduce((sum, entry) => sum + entry.macros.kcal!, 0)) +
        " kcal.",
      "neutral",
      {
        label: "Undo",
        run: () => undoEntries("/nutrition/entries", entries, meal.name),
      },
    );
    emit("logged");
  });
function remove() {
  if (!confirm("Delete " + props.meal.name + "? Logged food stays.")) return;
  void run(async () => {
    await apiJson(
      "/nutrition/meals/" +
        props.meal.id +
        "?revision=" +
        encodeURIComponent(props.meal.revision),
      { method: "DELETE" },
    );
    emit("removed");
  });
}
</script>
<template>
  <form class="meal-view" @submit.prevent="log">
    <p v-if="meal.notes" class="meal-view-notes">{{ meal.notes }}</p>
    <InlineNotice v-if="problem" tone="error">{{ problem }}</InlineNotice>
    <div v-else class="meal-view-target">
      <label
        >Fit to<select v-model.number="share" :disabled="busy">
          <option
            v-for="choice in choices"
            :key="choice.value"
            :value="choice.value"
          >
            {{ choice.label }}
          </option>
        </select></label
      >
      <output v-if="target" aria-label="Target calories"
        >{{ kcal(target.kcal) }} kcal</output
      >
    </div>
    <InlineNotice v-if="fitError" tone="error"
      >{{ fitError }}
      <button type="button" @click="fit">Retry</button></InlineNotice
    >
    <p v-if="message" class="meal-view-message" role="status">{{ message }}</p>
    <ul :aria-busy="fitting">
      <li v-for="(item, index) in meal.items" :key="item.position">
        <span>
          <strong>{{ item.name }}</strong>
          <small v-if="amounts[index] !== item.quantity"
            >Saved: {{ fmt(item.quantity) }} {{ item.unit }}</small
          >
        </span>
        <span class="meal-view-amount"
          ><DecimalField
            :model-value="amounts[index]"
            :aria-label="`Amount of ${item.name} (${item.unit})`"
            min="0"
            max="100000"
            required
            :disabled="busy || fitting || !!problem"
            @update:model-value="change(index, $event)"
          />{{ item.unit }}</span
        >
      </li>
    </ul>
    <button
      v-if="own.size && !problem"
      type="button"
      class="meal-view-again"
      :disabled="busy"
      @click="fit"
    >
      {{ share ? "Fit again" : "Back to the saved amounts" }}
    </button>
    <table v-if="!problem">
      <thead>
        <tr>
          <th><span class="visually-hidden">Nutrient</span></th>
          <th scope="col">Meal</th>
          <th v-if="target" scope="col">Target</th>
          <th scope="col">Left after</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.label">
          <th scope="row">{{ row.label }}</th>
          <td>{{ row.meal }}</td>
          <td v-if="target">{{ row.target }}</td>
          <td>{{ row.left }}</td>
        </tr>
      </tbody>
    </table>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <div class="actions">
      <button
        type="submit"
        class="dashboard-primary"
        :disabled="busy || !ready"
      >
        {{
          day === today() ? "Log meal" : "Log meal for " + formatDay(day)
        }}</button><button type="button" :disabled="busy" @click="emit('edit')">
        Edit meal</button
      ><button type="button" class="danger" :disabled="busy" @click="remove">
        Delete
      </button>
    </div>
  </form>
</template>
<style scoped>
.nutrition-tracker .meal-view {
  display: grid;
  max-width: none;
  gap: 14px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.meal-view p {
  margin: 0;
}
.meal-view-notes {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.meal-view-target {
  display: flex;
  align-items: end;
  gap: 14px;
}
.meal-view-target > label {
  flex: 1;
  min-width: 0;
}
.meal-view-target select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  font-size: 16px;
}
.meal-view-target > output {
  flex: none;
  line-height: 44px;
  font-weight: 600;
}
.nutrition-tracker .meal-view-message {
  color: var(--warning);
}
.meal-view ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.meal-view li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 60px;
  padding-block: 6px;
  border-top: 1px solid var(--line);
}
.meal-view li > span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}
.meal-view li strong {
  display: block;
  font-weight: 600;
  line-height: 1.3;
}
.meal-view li small {
  color: var(--muted);
  font-size: 0.84rem;
}
.meal-view-amount {
  display: grid;
  flex: none;
  grid-template-columns: 84px 1.6em;
  align-items: center;
  gap: 8px;
  color: var(--muted);
}
.nutrition-tracker .meal-view-amount > input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  font-size: 16px;
  text-align: end;
}
.meal-view-again {
  justify-self: start;
  min-height: 44px;
}
.meal-view table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}
.meal-view :is(th, td) {
  padding: 6px 0 6px 8px;
  border-top: 1px solid var(--line);
  font-weight: 400;
  text-align: end;
}
.meal-view thead th {
  color: var(--muted);
  font-size: 0.82rem;
}
.meal-view th:first-child {
  padding-inline-start: 0;
  color: var(--muted);
  text-align: start;
}
</style>
