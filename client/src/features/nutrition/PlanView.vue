<script setup lang="ts">
import { computed, ref } from "vue";
import { apiJson } from "../../shared/api";
import DecimalField from "../../shared/DecimalField.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import {
  bookingFailure,
  confirmBooking,
  pendingBooking,
} from "../../shared/pendingBooking";
import RowMenu from "../../shared/RowMenu.vue";
import { useAction } from "../../shared/useAction";
import { undoEntries } from "../palette/undo";
import FoodPicker from "./FoodPicker.vue";
import type { Values } from "./meals";
import {
  addItem,
  adjustable,
  adjustRequest,
  countedItem,
  goalRequest,
  logRequest,
  maxPlanItems,
  planAmount,
  planGroups,
  planMisses,
  planTotals,
  readyItems,
  removeItem,
  setAmount,
  swapItem,
  toggleLock,
  type PlanItem,
  type PlanMeal,
  type PlanOptions,
} from "./plans";
import { fmt, formatDay, kcal, today, type Entry, type Food } from "./types";

/** One plan before it is logged. Everything here is for this time only. */
const props = defineProps<{
  meals: PlanMeal[];
  name: string;
  items: PlanItem[];
  /** Without one, the plan was opened with its saved amounts. */
  target?: Values;
  day: string;
  options: PlanOptions;
  /** What is left of the day, which can be negative. Null while unknown. */
  remaining: Values | null;
  foods: Food[];
}>();
const emit = defineEmits<{
  logged: [];
  exclude: [item: PlanItem];
  /** One of the saved meals is replaced, or a new one is made from it. */
  save: [mealId: string, items: PlanItem[], variant: boolean];
}>();
const items = ref<PlanItem[]>(props.items);
const target = ref(props.target);
const swapping = ref<number>();
const edited = ref(false);
const groups = computed(() => planGroups(props.meals, items.value));
/** Foods added by hand belong to the meal, but not to one of two. */
const only = computed(() =>
  props.meals.length === 1 ? props.meals[0].mealId : null,
);
const save = (mealId: string, variant: boolean) =>
  emit(
    "save",
    mealId,
    items.value.filter((item) => item.mealId === mealId),
    variant,
  );
defineExpose({
  /** Foods of one meal belong to the one it was saved as. */
  moveMeal(from: string, to: string) {
    for (const { mealId, foodId, savedQuantity } of props.items)
      if (mealId === from && saved.has(from + foodId))
        saved.set(to + foodId, savedQuantity);
    items.value = items.value.map((item) =>
      item.mealId === from ? { ...item, mealId: to } : item,
    );
  },
});
/** Foods whose amount is entered in the other unit than first shown. */
const switched = ref(new Set<string>());
const { busy, error, run } = useAction("Could not calculate this meal.");

function update(next: PlanItem[]) {
  items.value = next;
  edited.value = true;
  swapping.value = undefined;
}
const counted = new Map<string, boolean>();
/** The unit stays while an amount is typed that is no whole count. */
function inPieces(item: PlanItem) {
  if (!item.amountPerPiece) return false;
  if (!counted.has(item.foodId)) counted.set(item.foodId, countedItem(item));
  return counted.get(item.foodId) !== switched.value.has(item.foodId);
}
function switchUnit(item: PlanItem) {
  const next = new Set(switched.value);
  if (!next.delete(item.foodId)) next.add(item.foodId);
  switched.value = next;
}
const rounded = (value: number) => Math.round(value * 100) / 100;
const shown = (item: PlanItem) =>
  item.quantity === null
    ? null
    : inPieces(item)
      ? rounded(item.quantity / item.amountPerPiece!)
      : item.quantity;
/** The amounts in the saved meal. Foods added by hand have none. */
const saved = new Map(
  props.items
    .filter((item) => !item.snack)
    .map((item) => [item.mealId + item.foodId, item.savedQuantity]),
);
const savedAmount = (item: PlanItem) => saved.get(item.mealId + item.foodId);
/** What the field does not show. */
const note = (item: PlanItem) => {
  const amount = savedAmount(item);
  return [
    ...(item.snack ? ["Snack"] : []),
    ...(item.amountPerPiece ? [planAmount(item)] : []),
    ...(amount !== undefined && item.quantity !== amount
      ? ["saved " + fmt(amount) + " " + item.unit]
      : []),
  ].join(" · ");
};
const enter = (index: number, value: number | null) => {
  const item = items.value[index];
  const swap = swapping.value;
  update(
    setAmount(
      items.value,
      index,
      value === null
        ? null
        : inPieces(item)
          ? rounded(value * item.amountPerPiece!)
          : value,
    ),
  );
  swapping.value = swap;
};

const adjust = () =>
  run(async () => {
    const result = await apiJson<{ target: Values; items: PlanItem[] }>(
      "/nutrition/plans/adjust",
      {
        method: "POST",
        body: JSON.stringify({
          ...goalRequest(props.day, props.options),
          items: adjustRequest(items.value),
        }),
      },
    );
    target.value = result.target;
    items.value = result.items;
  });

const totals = computed(() => planTotals(items.value));
const misses = computed(() =>
  target.value ? planMisses(items.value, target.value) : [],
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
      target: target.value ? text(target.value[key]) : "",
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
const ready = computed(() => readyItems(items.value));

const log = () =>
  run(async () => {
    const owner = appUser.value?.id;
    const { name, day } = props;
    const values = { day, items: logRequest(items.value) };
    // The same request ID for every retry, so a lost answer cannot log twice.
    const booking = await pendingBooking("nutrition-meal", values, owner);
    let entries: Entry[];
    try {
      ({ entries } = await apiJson<{ entries: Entry[] }>(
        "/nutrition/plans/log",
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
        name +
        " · " +
        kcal(entries.reduce((sum, entry) => sum + entry.macros.kcal!, 0)) +
        " kcal.",
      "neutral",
      {
        label: "Undo",
        run: () => undoEntries("/nutrition/entries", entries, name),
      },
    );
    emit("logged");
  });
</script>
<template>
  <form class="plan-view" @submit.prevent="log">
    <div
      class="plan-group"
      :role="group.name ? 'group' : undefined"
      v-for="group in groups"
      :key="group.name"
      :aria-label="group.name || undefined"
    >
      <header v-if="group.name">
        <h3>{{ group.name }}</h3>
        <RowMenu
          v-if="edited && group.mealId"
          :label="'More for ' + group.name"
        >
          <button
            type="button"
            :disabled="busy || !ready"
            @click="save(group.mealId, false)"
          >
            Update meal
          </button>
          <button
            type="button"
            :disabled="busy || !ready"
            @click="save(group.mealId, true)"
          >
            Save as variant
          </button>
        </RowMenu>
      </header>
      <ul>
        <li v-for="{ item, index } in group.rows" :key="index + item.foodId">
          <span class="plan-name">
            <strong>{{ item.name }}</strong>
            <small v-if="note(item)">{{ note(item) }}</small>
          </span>
          <span class="plan-amount"
            ><DecimalField
              :model-value="shown(item)"
              :aria-label="`Amount of ${item.name} (${inPieces(item) ? 'pieces' : item.unit})`"
              min="0"
              max="100000"
              required
              :disabled="busy"
              @update:model-value="enter(index, $event)"
            /><button
              v-if="item.amountPerPiece"
              type="button"
              class="plan-unit"
              :aria-label="`Enter ${item.name} in ${inPieces(item) ? item.unit : 'pieces'}`"
              @click="switchUnit(item)"
            >
              {{ inPieces(item) ? "pcs" : item.unit }}</button
            ><span v-else class="plan-unit">{{ item.unit }}</span></span
          >
          <button
            type="button"
            class="plan-lock"
            :aria-label="'Keep the amount of ' + item.name"
            :aria-pressed="item.locked"
            :disabled="busy"
            @click="update(toggleLock(items, index))"
          >
            <AppIcon :name="item.locked ? 'locked' : 'unlocked'" :size="18" />
          </button>
          <RowMenu :label="'More for ' + item.name">
            <button type="button" @click="swapping = index">Swap</button>
            <button
              v-if="day === today()"
              type="button"
              @click="emit('exclude', item)"
            >
              Don’t have it
            </button>
            <button
              v-if="items.length > 1"
              type="button"
              class="danger"
              @click="update(removeItem(items, index))"
            >
              Remove
            </button>
          </RowMenu>
          <div v-if="swapping === index" class="plan-swap">
            <FoodPicker
              :label="`Instead of ${item.name}`"
              :foods="foods"
              @select="update(swapItem(items, index, $event))"
            />
            <button type="button" @click="swapping = undefined">Cancel</button>
          </div>
        </li>
      </ul>
    </div>
    <button
      type="button"
      class="plan-adjust"
      :disabled="busy || !adjustable(items) || !ready"
      @click="adjust"
    >
      Adjust the rest
    </button>
    <FoodPicker
      v-if="items.length < maxPlanItems"
      label="Add a food"
      :foods="foods"
      @select="update(addItem(items, $event, only))"
    />
    <p v-if="misses.length" class="plan-misses" role="status">
      {{ misses.join(" · ") }}
    </p>
    <table>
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
        {{ day === today() ? "Log meal" : "Log meal for " + formatDay(day) }}
      </button>
      <template v-if="edited && only">
        <button
          type="button"
          :disabled="busy || !ready"
          @click="save(only, false)"
        >
          Update meal
        </button>
        <button
          type="button"
          :disabled="busy || !ready"
          @click="save(only, true)"
        >
          Save as variant
        </button>
      </template>
    </div>
  </form>
</template>
<style scoped>
.nutrition-tracker .plan-view {
  display: grid;
  max-width: none;
  gap: 14px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.plan-group > ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.plan-group > ul > li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 44px 44px;
  align-items: center;
  gap: 0 4px;
  min-height: 60px;
  padding-block: 6px;
  border-bottom: 1px solid var(--line);
}
.plan-group > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
}
.plan-view h3 {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--muted);
  font-size: 0.88rem;
  font-weight: 550;
}
.plan-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.plan-name strong {
  display: block;
  font-weight: 600;
  line-height: 1.3;
}
.plan-name small {
  color: var(--muted);
  font-size: 0.84rem;
}
.plan-amount {
  display: grid;
  grid-template-columns: 76px 44px;
  align-items: center;
  gap: 4px;
  color: var(--muted);
}
.nutrition-tracker .plan-amount > input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  font-size: 16px;
  text-align: end;
}
.plan-unit {
  padding-inline: 4px;
}
.nutrition-tracker .plan-view button.plan-unit {
  min-height: 44px;
  border-color: transparent;
  background: transparent;
  color: var(--text);
  text-align: start;
  text-decoration: underline dotted;
  text-underline-offset: 4px;
}
.nutrition-tracker .plan-view .plan-lock {
  display: grid;
  place-items: center;
  width: 44px;
  min-height: 44px;
  padding: 0;
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
.nutrition-tracker .plan-view .plan-lock[aria-pressed="true"] {
  color: var(--text);
}
.plan-swap {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px;
  padding-block: 8px;
}
.plan-swap > button {
  align-self: start;
  min-height: 44px;
  margin-top: 1.6em;
}
.plan-adjust {
  justify-self: start;
  min-height: 44px;
}
.nutrition-tracker .plan-view .plan-misses {
  margin: 0;
  color: var(--warning);
}
.plan-view table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}
.plan-view :is(th, td) {
  padding: 6px 0 6px 8px;
  border-top: 1px solid var(--line);
  font-weight: 400;
  text-align: end;
}
.plan-view thead th {
  color: var(--muted);
  font-size: 0.82rem;
}
.plan-view th:first-child {
  padding-inline-start: 0;
  color: var(--muted);
  text-align: start;
}
/* The name gets its own line, so that it stays readable on a phone. */
@media (max-width: 520px) {
  .plan-group > ul > li {
    grid-template-columns: minmax(0, 1fr) 44px 44px;
  }
  .plan-name {
    grid-column: 1 / -1;
  }
}
</style>
