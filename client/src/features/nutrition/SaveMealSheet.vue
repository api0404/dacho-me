<script setup lang="ts">
import { computed, ref } from "vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import { toast } from "../../shared/mobile/toast";
import { navigate } from "../../shared/navigation";
import MealEditor from "./MealEditor.vue";
import {
  draftFromEntries,
  entryProblem,
  maxItems,
  type Meal,
  type MealDraft,
} from "./meals";
import { entryAmount, type Entry, type Food } from "./types";

/** Turns logged food into a meal: first which entries, then their rules. */
const props = defineProps<{
  entries: Entry[];
  foods: Food[];
  foodsById: ReadonlyMap<string, Food>;
}>();
const open = defineModel<boolean>("open", { required: true });
const chosen = ref<string[]>([]);
const draft = ref<MealDraft>();
const sheet = ref<InstanceType<typeof AppSheet>>();
const editor = ref<InstanceType<typeof MealEditor>>();
const rows = computed(() =>
  props.entries.map((entry) => {
    const food = props.foodsById.get(entry.foodId ?? "");
    return {
      entry,
      name: food?.name || entry.name || "Food entry",
      problem: entryProblem(entry, food),
    };
  }),
);
const selection = computed(() =>
  props.entries.filter((entry) => chosen.value.includes(entry.id)),
);
function close() {
  open.value = false;
  draft.value = undefined;
  chosen.value = [];
}
function saved(meal: Meal) {
  sheet.value?.dismiss();
  toast("Saved " + meal.name + ".", "neutral", {
    label: "Open Meals",
    run: () => navigate("/nutrition#meals"),
  });
}
</script>
<template>
  <AppSheet
    ref="sheet"
    class="food-sheet"
    close-text="Close"
    :open="open"
    title="Save as meal"
    :may-close="() => editor?.mayClose() ?? true"
    @close="close"
  >
    <MealEditor
      v-if="draft"
      ref="editor"
      :draft="draft"
      :foods="foods"
      @saved="saved"
      @cancel="sheet?.leave()"
    />
    <form
      v-else-if="open"
      class="meal-selection"
      @submit.prevent="draft = draftFromEntries(selection, foodsById)"
    >
      <fieldset>
        <legend>Which foods belong to the meal?</legend>
        <label v-for="{ entry, name, problem } in rows" :key="entry.id">
          <input
            v-model="chosen"
            type="checkbox"
            :value="entry.id"
            :disabled="!!problem"
          />
          <span
            ><strong>{{ name }}</strong
            ><small
              >{{ entryAmount(entry)
              }}<template v-if="problem"> · {{ problem }}</template></small
            ></span
          >
        </label>
      </fieldset>
      <p v-if="selection.length > maxItems" role="status">
        A meal can have up to {{ maxItems }} ingredients.
      </p>
      <div class="actions">
        <button
          type="submit"
          class="dashboard-primary"
          :disabled="!selection.length || selection.length > maxItems"
        >
          Continue
        </button>
      </div>
    </form>
  </AppSheet>
</template>
<style scoped>
.nutrition-tracker .meal-selection {
  display: grid;
  max-width: none;
  gap: 14px;
}
.nutrition-tracker .meal-selection fieldset {
  min-width: 0;
  padding: 0;
  border: 0;
}
.meal-selection legend {
  margin-bottom: 8px;
  padding: 0;
}
.meal-selection label {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding-block: 6px;
  border-top: 1px solid var(--line);
}
.meal-selection input {
  flex: none;
  width: 20px;
  height: 20px;
  min-height: 0;
  margin: 0;
}
.meal-selection label > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.meal-selection strong {
  display: block;
  color: var(--text);
  font-weight: 600;
}
.meal-selection label:has(:disabled) strong {
  color: var(--muted);
  font-weight: 450;
}
.meal-selection small {
  color: var(--muted);
}
</style>
