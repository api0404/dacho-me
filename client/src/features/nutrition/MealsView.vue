<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { errorMessage } from "../../shared/errorMessage";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import { useViewState } from "../../shared/mobile/runtime";
import SectionHeading from "../../shared/SectionHeading.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import MealEditor from "./MealEditor.vue";
import {
  draftFromMeal,
  effortLabels,
  macroTypeLabels,
  mealProblem,
  type Meal,
  type MealDraft,
} from "./meals";
import { fmt, kcal, type Food } from "./types";

/** The saved meals and their editor. Meals are eaten from Today. */
defineProps<{ foods: Food[] }>();
const meals = ref<Meal[]>();
const loading = ref(true);
const error = ref("");
const effort = useViewState<string>("meal-effort", "");
const macroType = useViewState<string>("meal-macro-type", "");
const shown = computed(() =>
  (meals.value ?? []).filter(
    (meal) =>
      (!effort.value || meal.effort === effort.value) &&
      (!macroType.value || meal.macroType === macroType.value),
  ),
);
const editing = ref<{ meal?: Meal; draft: MealDraft }>();
const editorSheet = ref<InstanceType<typeof AppSheet>>();
const editor = ref<InstanceType<typeof MealEditor>>();

let version = 0;
async function load(quiet = false) {
  const current = ++version,
    fresh = refresh.freshness.capture();
  if (!quiet) loading.value = true;
  try {
    const list = await apiJson<{ meals: Meal[] }>("/nutrition/meals");
    if (current !== version) return;
    meals.value = list.meals;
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
  meals.value = meals.value?.filter((meal) => meal.id !== id);
  editorSheet.value?.dismiss();
}
const traits = (meal: Meal) =>
  [
    meal.effort === "normal" ? "" : effortLabels[meal.effort],
    meal.macroType ? macroTypeLabels[meal.macroType] : "",
  ]
    .filter(Boolean)
    .join(" · ");
</script>
<template>
  <section class="dashboard-panel meals" aria-labelledby="meals-heading">
    <header class="dashboard-panel-header">
      <SectionHeading heading-id="meals-heading" title="Meals"
        ><button type="button" @click="edit()">New meal</button></SectionHeading
      >
      <div v-if="meals?.length" class="meals-filters">
        <label
          ><span class="visually-hidden">Effort</span
          ><select v-model="effort">
            <option value="">Any effort</option>
            <option
              v-for="(label, value) in effortLabels"
              :key="value"
              :value="value"
            >
              {{ label }}
            </option>
          </select></label
        >
        <label
          ><span class="visually-hidden">Macros</span
          ><select v-model="macroType">
            <option value="">All macros</option>
            <option
              v-for="(label, value) in macroTypeLabels"
              :key="value"
              :value="value"
            >
              {{ label }}
            </option>
          </select></label
        >
      </div>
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
      Save foods you eat together. Today then suggests which meal fits what is
      left of your day. <a href="/nutrition#today">Open today’s log</a>
    </p>
    <p v-else-if="meals && !shown.length" class="nutrition-panel-empty">
      No meals match these filters.
    </p>
    <ul v-if="shown.length">
      <li v-for="meal in shown" :key="meal.id">
        <button type="button" class="food-row-name" @click="edit(meal)">
          <span class="visually-hidden">Edit </span>
          <strong>{{ meal.name }}</strong>
          <small v-if="meal.totals"
            ><b>{{ kcal(meal.totals.kcal) }} kcal</b> ·
            <span>P {{ fmt(meal.totals.protein) }}</span> ·
            <span>C {{ fmt(meal.totals.carbs) }}</span> ·
            <span>F {{ fmt(meal.totals.fat) }}</span></small
          >
          <small v-if="traits(meal)">{{ traits(meal) }}</small>
          <small v-if="!meal.totals" class="meals-problem">{{
            mealProblem(meal)
          }}</small>
        </button>
      </li>
    </ul>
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
        @removed="removed"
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
.meals-filters {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 14px;
}
.nutrition-tracker .meals-filters select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  font-size: 16px;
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
