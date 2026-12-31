<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { errorMessage } from "../../shared/errorMessage";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import MealEditor from "./MealEditor.vue";
import MealView from "./MealView.vue";
import {
  draftFromMeal,
  mealProblem,
  type Meal,
  type MealDraft,
  type Values,
} from "./meals";
import { fmt, kcal, type Day, type Food } from "./types";

/** The saved meals. Selecting one fits it to what is left of the day. */
const props = defineProps<{ day: string; foods: Food[] }>();
const meals = ref<Meal[]>();
const summary = ref<Day>();
const loading = ref(true);
const error = ref("");
const openId = ref<string>();
const open = computed(() =>
  meals.value?.find((meal) => meal.id === openId.value),
);
const editing = ref<{ meal?: Meal; draft: MealDraft }>();
const viewSheet = ref<InstanceType<typeof AppSheet>>();
const editorSheet = ref<InstanceType<typeof AppSheet>>();
const editor = ref<InstanceType<typeof MealEditor>>();

const remaining = computed<Values | null>(() => {
  const { targets, totals, count } = summary.value ?? {};
  if (!targets || !totals) return null;
  const keys = ["kcal", "protein", "carbs", "fat"] as const;
  // A total that is missing although food was logged is unknown, not zero.
  if (count && keys.some((key) => totals[key] == null)) return null;
  return Object.fromEntries(
    keys.map((key) => [key, targets[key] - (totals[key] ?? 0)]),
  ) as Values;
});

let version = 0;
async function load(quiet = false) {
  const current = ++version,
    fresh = refresh.freshness.capture();
  if (!quiet) loading.value = true;
  try {
    const [list, day] = await Promise.all([
      apiJson<{ meals: Meal[] }>("/nutrition/meals"),
      apiJson<Day>("/nutrition/day?date=" + props.day),
    ]);
    if (current !== version) return;
    meals.value = list.meals;
    summary.value = day;
    error.value = "";
    refresh.freshness.markFresh(fresh);
  } catch (cause) {
    if (current === version)
      error.value = errorMessage(cause, "Could not load meals.");
  } finally {
    if (current === version) loading.value = false;
  }
}
const refresh = useRecordRefresh({
  domains: ["nutrition"],
  isActive: () => location.pathname.replace(/\/$/, "") === "/nutrition",
  canRefresh: () => !loading.value,
  load: () => load(true),
});
onMounted(() => load());
watch(
  () => props.day,
  () => load(),
);

function edit(meal?: Meal) {
  editing.value = { meal, draft: draftFromMeal(meal) };
}
function saved(meal: Meal) {
  meals.value = [
    meal,
    ...(meals.value ?? []).filter((item) => item.id !== meal.id),
  ];
  editorSheet.value?.dismiss();
}
function removed(id: string) {
  viewSheet.value?.dismiss();
  meals.value = meals.value?.filter((meal) => meal.id !== id);
}
</script>
<template>
  <section class="dashboard-panel meals" aria-labelledby="meals-heading">
    <header class="dashboard-panel-header">
      <SectionHeading heading-id="meals-heading" title="Meals"
        ><button type="button" @click="edit()">New meal</button></SectionHeading
      >
    </header>
    <InlineNotice v-if="error" class="dashboard-inset" tone="error"
      >{{ error }}
      <button type="button" @click="load()">Retry</button></InlineNotice
    >
    <LoadingSkeleton
      v-if="loading && !meals"
      class="dashboard-inset"
      label="Loading meals…"
    />
    <p v-else-if="meals && !meals.length" class="nutrition-panel-empty">
      Save foods you eat together and fit them to what is left of your day.
      <a href="/nutrition#today">Open today’s log</a>
    </p>
    <ul v-if="meals?.length">
      <li v-for="meal in meals" :key="meal.id">
        <button type="button" class="food-row-name" @click="openId = meal.id">
          <strong>{{ meal.name }}</strong>
          <small v-if="meal.totals"
            ><b>{{ kcal(meal.totals.kcal) }} kcal</b> ·
            <span>P {{ fmt(meal.totals.protein) }}</span> ·
            <span>C {{ fmt(meal.totals.carbs) }}</span> ·
            <span>F {{ fmt(meal.totals.fat) }}</span></small
          >
          <small v-else class="meals-problem">{{ mealProblem(meal) }}</small>
        </button>
      </li>
    </ul>
    <AppSheet
      ref="viewSheet"
      class="food-sheet"
      close-text="Close"
      :open="!!open"
      :title="open?.name ?? 'Meal'"
      @close="openId = undefined"
    >
      <MealView
        v-if="open"
        :key="open.id"
        :meal="open"
        :day="day"
        :remaining="remaining"
        @logged="viewSheet?.dismiss()"
        @edit="edit(open)"
        @removed="removed(open.id)"
      />
    </AppSheet>
    <AppSheet
      ref="editorSheet"
      class="food-sheet"
      close-text="Close"
      :open="!!editing"
      :title="editing?.meal ? 'Edit meal' : 'New meal'"
      :may-close="() => editor?.mayClose() ?? true"
      @close="editing = undefined"
    >
      <MealEditor
        v-if="editing"
        ref="editor"
        :draft="editing.draft"
        :meal="editing.meal"
        :foods="foods"
        @saved="saved"
        @cancel="editorSheet?.leave()"
      />
    </AppSheet>
  </section>
</template>
<style scoped>
.meals > ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.meals li {
  border-top: 1px solid var(--line);
}
.nutrition-tracker .meals .food-row-name {
  width: 100%;
  padding-inline-end: var(--dashboard-panel-padding);
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
}
.meals .food-row-name:focus-visible {
  outline-offset: -2px;
}
@media (hover: hover) {
  .nutrition-tracker .meals .food-row-name:hover {
    background: var(--panel-hover);
  }
}
.meals .food-row-name b {
  color: var(--text);
  font-weight: 550;
}
.meals .food-row-name small > span {
  white-space: nowrap;
}
.meals .food-row-name > .meals-problem {
  color: var(--warning);
  white-space: normal;
}
</style>
