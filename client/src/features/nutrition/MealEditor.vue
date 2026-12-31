<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { apiJson } from "../../shared/api";
import DecimalField from "../../shared/DecimalField.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { useAction } from "../../shared/useAction";
import {
  flexibleItems,
  maxFlexible,
  maxItems,
  mealRequest,
  newItem,
  releaseFollowers,
  setMode,
  setQuantity,
  type DraftItem,
  type Meal,
  type MealDraft,
} from "./meals";
import { loggable, searchMatches, type Food } from "./types";

/** Name, notes and ingredients of a meal with the rule of each ingredient. */
const props = defineProps<{
  /** The state to start from. */
  draft: MealDraft;
  /** The meal to replace. Without it, a new one is created. */
  meal?: Meal;
  foods: Food[];
}>();
const emit = defineEmits<{ saved: [meal: Meal]; cancel: [] }>();
const draft = reactive<MealDraft>(JSON.parse(JSON.stringify(props.draft)));
const search = ref("");
const { busy, error, run } = useAction("Could not save this meal.");

const before = JSON.stringify(draft);
let saved = false;
const changed = () => !saved && JSON.stringify(draft) !== before;
/** Asks before unsaved changes are lost. */
const mayClose = () =>
  !changed() || confirm("Discard the unsaved changes to this meal?");
defineExpose({ mayClose });
function warn(event: BeforeUnloadEvent) {
  if (changed()) event.preventDefault();
}
onMounted(() => window.addEventListener("beforeunload", warn));
onBeforeUnmount(() => window.removeEventListener("beforeunload", warn));

const matches = computed(() =>
  search.value.trim()
    ? props.foods
        .filter((food) => loggable(food) && searchMatches(food, search.value))
        .slice(0, 6)
    : [],
);
function add(food: Food) {
  draft.items.push(
    newItem(
      food,
      food.suggested ?? food.typical ?? 100,
      flexibleItems(draft.items).length < maxFlexible,
    ),
  );
  search.value = "";
}
function remove(item: DraftItem) {
  draft.items.splice(draft.items.indexOf(item), 1);
  releaseFollowers(draft.items);
}
const save = () =>
  run(async () => {
    const { body, problem } = mealRequest(draft);
    if (!body) throw new Error(problem);
    const meal = await apiJson<Meal>(
      "/nutrition/meals" + (props.meal ? "/" + props.meal.id : ""),
      {
        method: props.meal ? "PUT" : "POST",
        body: JSON.stringify({ ...body, revision: props.meal?.revision }),
      },
    );
    saved = true;
    emit("saved", meal);
  });
</script>
<template>
  <form class="food-edit meal-edit" @submit.prevent="save">
    <label
      >Name<input v-model.trim="draft.name" maxlength="150" required
    /></label>
    <h3>Ingredients</h3>
    <ul v-if="draft.items.length" class="meal-edit-items">
      <li v-for="item in draft.items" :key="item.key">
        <div class="meal-edit-head">
          <strong>{{ item.name }}</strong><button
            type="button"
            :aria-label="'Remove ' + item.name"
            @click="remove(item)"
          >
            Remove
          </button>
        </div>
        <p v-if="item.unitChanged && !item.quantity" class="meal-edit-note">
          This food is now measured in {{ item.unit }}. Enter its amount again.
        </p>
        <div class="meal-edit-rule">
          <label
            >Amount ({{ item.unit }})<DecimalField
              :model-value="item.quantity"
              :aria-label="`Amount of ${item.name} (${item.unit})`"
              min="0.01"
              max="100000"
              required
              @update:model-value="setQuantity(item, $event)"
          /></label>
          <label
            >Rule<select
              :value="item.mode"
              :aria-label="'Rule for ' + item.name"
              @change="
                setMode(
                  draft.items,
                  item,
                  ($event.target as HTMLSelectElement)
                    .value as DraftItem['mode'],
                )
              "
            >
              <option value="fixed">Always this amount</option>
              <option value="flexible">Between … and …</option>
              <option
                value="follows"
                :disabled="!flexibleItems(draft.items, item.key).length"
              >
                Scales with …
              </option>
            </select></label
          >
        </div>
        <div v-if="item.mode === 'flexible'" class="meal-edit-range">
          <label
            >From<DecimalField
              v-model="item.minimum"
              :aria-label="`Minimum of ${item.name} (${item.unit})`"
              min="0"
              max="100000"
              required /></label
          ><label
            >To<DecimalField
              v-model="item.maximum"
              :aria-label="`Maximum of ${item.name} (${item.unit})`"
              min="0.01"
              max="100000"
              required /></label
          ><label
            >In steps of<DecimalField
              v-model="item.step"
              :aria-label="`Steps of ${item.name} (${item.unit})`"
              min="0.01"
              max="100000"
              required
          /></label>
        </div>
        <label v-if="item.mode === 'follows'"
          >Scales with<select
            v-model="item.follows"
            :aria-label="item.name + ' scales with'"
          >
            <option
              v-for="lead in flexibleItems(draft.items, item.key)"
              :key="lead.key"
              :value="lead.key"
            >
              {{ lead.name }}
            </option>
          </select></label
        >
      </li>
    </ul>
    <template v-if="draft.items.length < maxItems">
      <label
        >Add an ingredient<input
          v-model="search"
          class="nutrition-search"
          type="search"
          placeholder="Food, brand, or barcode"
          maxlength="120"
          @keydown.enter.prevent="matches[0] && add(matches[0])"
      /></label>
      <ul v-if="matches.length" class="meal-edit-matches">
        <li v-for="food in matches" :key="food.id">
          <button type="button" @click="add(food)">
            {{ food.name }} <small v-if="food.brand">{{ food.brand }}</small>
          </button>
        </li>
      </ul>
      <p v-else-if="search.trim()" class="meal-edit-note" role="status">
        No matching personal foods. Add new ones in Foods first.
      </p>
    </template>
    <label
      >Notes<textarea
        v-model.trim="draft.notes"
        maxlength="800"
        rows="2"
      ></textarea>
    </label>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <div class="actions">
      <button type="submit" class="dashboard-primary" :disabled="busy">
        {{ busy ? "Saving…" : "Save meal" }}</button><button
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
.meal-edit h3 {
  margin: 8px 0 0;
  font-size: 1rem;
}
.nutrition-tracker .meal-edit select {
  width: 100%;
  min-width: 0;
  font-size: max(16px, 1em);
}
.meal-edit ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.meal-edit-items > li {
  display: grid;
  gap: 10px;
  padding-block: 12px;
  border-top: 1px solid var(--line);
}
.meal-edit-items {
  border-bottom: 1px solid var(--line);
}
.meal-edit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.meal-edit-head > strong {
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.nutrition-tracker .meal-edit-head > button {
  flex: none;
  min-height: 44px;
  padding-inline: 4px;
  border: 0;
  background: transparent;
  color: var(--muted);
}
/* Room for the longest rule on a narrow phone. */
.meal-edit-rule {
  display: grid;
  grid-template-columns: minmax(80px, 1fr) minmax(190px, 2fr);
  gap: 8px;
  white-space: nowrap;
}
.meal-edit-range {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: end;
  gap: 10px;
}
.nutrition-tracker .meal-edit-note {
  margin: 0;
  color: var(--muted);
  font-size: 0.88rem;
}
.meal-edit-matches > li + li {
  border-top: 1px solid var(--line);
}
.nutrition-tracker .meal-edit-matches button {
  width: 100%;
  min-height: 44px;
  padding-inline: 4px;
  border: 0;
  background: transparent;
  text-align: start;
  overflow-wrap: anywhere;
}
.meal-edit-matches small {
  color: var(--muted);
}
</style>
