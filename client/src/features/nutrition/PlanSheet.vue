<script setup lang="ts">
import { ref, watch } from "vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import { toast } from "../../shared/mobile/toast";
import MealEditor from "./MealEditor.vue";
import type { Meal, MealDraft, Values } from "./meals";
import PlanView from "./PlanView.vue";
import {
  draftFromPlan,
  type Plan,
  type PlanItem,
  type PlanOptions,
} from "./plans";
import type { Food } from "./types";

/** A plan to log, and the editor when it should become a saved meal. */
export type OpenPlan = Pick<Plan, "mealId" | "name" | "items"> & {
  target?: Values;
};
const props = defineProps<{
  day: string;
  options: PlanOptions;
  remaining: Values | null;
  meals: Meal[];
  foods: Food[];
  foodsById: ReadonlyMap<string, Food>;
}>();
const emit = defineEmits<{ exclude: [item: PlanItem]; saved: [meal: Meal] }>();
const plan = defineModel<OpenPlan>("plan");
const sheet = ref<InstanceType<typeof AppSheet>>();
const editorSheet = ref<InstanceType<typeof AppSheet>>();
const editor = ref<InstanceType<typeof MealEditor>>();
const editing = ref<{ draft: MealDraft; meal?: Meal }>();
watch(
  () => props.day,
  () => (plan.value = undefined),
);

function save(items: PlanItem[], variant: boolean) {
  const meal = props.meals.find((item) => item.id === plan.value?.mealId);
  if (!meal) return toast("This meal changed. Open it again.", "error");
  const draft = draftFromPlan(items, props.foodsById, meal);
  editing.value = variant
    ? { draft: { ...draft, name: meal.name + " (variant)" } }
    : { draft, meal };
}
function saved(meal: Meal) {
  // The plan stays as it is and now belongs to the meal it was saved as.
  if (plan.value) {
    plan.value.mealId = meal.id;
    plan.value.name = meal.name;
  }
  emit("saved", meal);
  editorSheet.value?.dismiss();
  toast("Saved " + meal.name + ".");
}
function exclude(item: PlanItem) {
  sheet.value?.dismiss();
  emit("exclude", item);
}
</script>
<template>
  <AppSheet
    ref="sheet"
    class="food-sheet"
    close-text="Close"
    :open="!!plan"
    :title="plan?.name ?? 'Meal'"
    @close="plan = undefined"
  >
    <PlanView
      v-if="plan"
      :meal-id="plan.mealId"
      :name="plan.name"
      :items="plan.items"
      :target="plan.target"
      :day="day"
      :options="options"
      :remaining="remaining"
      :foods="foods"
      @logged="sheet?.dismiss()"
      @exclude="exclude"
      @save="save"
    />
  </AppSheet>
  <AppSheet
    ref="editorSheet"
    class="food-sheet"
    close-text="Close"
    :open="!!editing"
    :title="editing?.meal ? 'Update meal' : 'Save as variant'"
    :may-close="() => editor?.mayClose() ?? true"
    @close="editing = undefined"
  >
    <MealEditor
      v-if="editing"
      ref="editor"
      :draft="editing.draft"
      :meal="editing.meal"
      :foods="foods"
      :can-delete="false"
      @saved="saved"
      @cancel="editorSheet?.leave()"
    />
  </AppSheet>
</template>
