<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, reactive, ref, watch } from "vue";
import { defaultSnackPortion } from "../../../../server/src/domains/nutrition/meal-fit";
import { apiJson } from "../../shared/api";
import FoodComposition from "./FoodComposition.vue";
import type { Food } from "./types";
const props = defineProps<{
  food?: Food;
  categories: string[];
  initialName?: string;
}>();
const emit = defineEmits<{ saved: []; cancel: [] }>();
const busy = ref(false);
const error = ref("");
const food = reactive({
  name: props.food?.name ?? props.initialName ?? "",
  brand: props.food?.brand ?? "",
  category: props.food?.category ?? "",
  unit: props.food?.unit ?? "g",
  source: props.food?.source || "Etikett",
  notes: props.food?.notes ?? "",
  favorite: props.food?.favorite ?? false,
  snack: props.food?.snack ?? false,
  snackMinimum: props.food?.snackMinimum ?? null,
  snackMaximum: props.food?.snackMaximum ?? null,
  typical: props.food?.typical ?? null,
  amountPerPiece: props.food?.amountPerPiece ?? null,
  macros: props.food
    ? { ...props.food.macros }
    : { kcal: null, protein: null, carbs: null, fat: null },
});
/** Follows the calories and the piece size until a limit is entered. */
const usual = computed(() =>
  defaultSnackPortion({
    unit: food.unit,
    kcal: food.macros.kcal || null,
    amountPerPiece: food.amountPerPiece || null,
  }),
);
watch(
  () => food.unit,
  () => (food.snackMinimum = food.snackMaximum = null),
);
const nutrients = {
  kcal: "Calories (kcal)",
  protein: "Protein (g)",
  carbs: "Carbs (g)",
  fat: "Fat (g)",
} as const;
async function save() {
  error.value = "";
  busy.value = true;
  try {
    await apiJson(
      props.food ? "/nutrition/foods/" + props.food.id : "/nutrition/foods",
      {
        method: props.food ? "PATCH" : "POST",
        body: JSON.stringify({
          ...food,
          typical: food.typical || null,
          amountPerPiece: food.amountPerPiece || null,
          snackMinimum: food.snackMinimum || null,
          snackMaximum: food.snackMaximum || null,
        }),
      },
    );
    emit("saved");
  } catch (cause) {
    error.value = errorMessage(cause, "Could not save this food.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="food-edit" @submit.prevent="save">
    <FoodComposition v-if="props.food" :food="props.food" />
    <label
      >Name<input v-model.trim="food.name" maxlength="150" required
    /></label>
    <div class="nutrient-inputs">
      <label>Brand<input v-model.trim="food.brand" maxlength="100" /></label>
      <label
        >Category<input
          v-model.trim="food.category"
          list="nutrition-categories"
          maxlength="80"
      /></label>
    </div>
    <datalist id="nutrition-categories">
      <option
        v-for="category in categories"
        :key="category"
        :value="category"
      ></option>
    </datalist>
    <div class="nutrient-inputs">
      <label
        >Nutrition basis<select v-model="food.unit">
          <option value="g">Per 100 g</option>
          <option value="ml">Per 100 ml</option>
        </select></label
      >
      <label
        >Typical quantity ({{ food.unit }})<input
          v-model.number="food.typical"
          type="number"
          inputmode="decimal"
          min="0.01"
          max="100000"
          step="any"
      /></label>
      <label
        >One piece ({{ food.unit }}, optional)<input
          v-model.number="food.amountPerPiece"
          type="number"
          inputmode="decimal"
          min="0.01"
          max="100000"
          step="any"
      /></label>
    </div>
    <div class="nutrient-inputs">
      <label v-for="(label, key) in nutrients" :key="key"
        >{{ label }} per 100 {{ food.unit }}
        <input
          v-model.number="food.macros[key]"
          type="number"
          inputmode="decimal"
          min="0"
          :max="key === 'kcal' ? 1000 : 100"
          step="any"
          required
        />
      </label>
    </div>
    <label
      >Nutrition data source
      <select v-model="food.source">
        <option value="Etikett">Verified label</option>
        <option value="Standardwert">Standard reference</option>
        <option value="Schätzung">Estimate</option>
      </select>
    </label>
    <label
      >Notes<textarea
        v-model.trim="food.notes"
        maxlength="800"
        rows="2"
      ></textarea>
    </label>
    <label class="check"
      ><input v-model="food.favorite" type="checkbox" />Favorite</label
    >
    <label class="check"
      ><input v-model="food.snack" type="checkbox" />Snack (can fill up a
      suggested meal)</label
    >
    <fieldset v-if="food.snack" class="nutrient-inputs snack-portion">
      <legend>Portion as a snack</legend>
      <label
        >At least ({{ food.unit }})<input
          v-model.number="food.snackMinimum"
          type="number"
          inputmode="decimal"
          min="0.01"
          max="100000"
          step="any"
          :placeholder="String(usual.minimum)" /></label
      ><label
        >At most ({{ food.unit }})<input
          v-model.number="food.snackMaximum"
          type="number"
          inputmode="decimal"
          :min="food.snackMinimum || 0.01"
          max="100000"
          step="any"
          :placeholder="String(usual.maximum)"
      /></label>
    </fieldset>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="actions">
      <button type="submit" :disabled="busy">
        {{ busy ? "Saving…" : "Save food" }}</button><button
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
.food-edit .snack-portion {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.snack-portion > legend {
  padding: 0 0 6px;
  font-weight: 550;
}
</style>
