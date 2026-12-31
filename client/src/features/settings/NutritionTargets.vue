<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import type { Goals } from "../nutrition/types";
const saved = ref<Goals>(),
  draft = ref({ kcal: 0, protein: 0, fat: 0 });
const busy = ref(false),
  error = ref(""),
  message = ref("");
const carbs = computed(
  () => (draft.value.kcal - 4 * draft.value.protein - 9 * draft.value.fat) / 4,
);
const changed = computed(
  () =>
    !!saved.value &&
    (["kcal", "protein", "fat"] as const).some(
      (key) => draft.value[key] !== saved.value![key],
    ),
);
function apply(goals: Goals) {
  saved.value = goals;
  draft.value = { kcal: goals.kcal, protein: goals.protein, fat: goals.fat };
}
async function load() {
  error.value = "";
  try {
    apply(await apiJson<Goals>("/nutrition/goals", { cache: "no-store" }));
  } catch (e) {
    error.value = errorMessage(e, "Could not load nutrition targets.");
  }
}
async function save() {
  busy.value = true;
  error.value = message.value = "";
  try {
    const result = await apiJson<{ goals: Goals }>("/nutrition/goals", {
      method: "PUT",
      body: JSON.stringify(draft.value),
    });
    apply(result.goals);
    message.value = "Targets saved.";
  } catch (e) {
    error.value = errorMessage(e, "Could not save targets.");
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>
<template>
  <section id="nutrition-targets" class="dashboard-panel dashboard-inset">
    <h2>Daily targets</h2>
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button v-if="!saved" type="button" @click="load">
        Retry
      </button></InlineNotice
    >
    <InlineNotice v-if="message">{{ message }}</InlineNotice>
    <LoadingSkeleton
      v-if="!saved && !error"
      layout="form"
      label="Loading daily targets…"
    />
    <form v-if="saved" class="tracker-form" @submit.prevent="save">
      <label
        >Calories (kcal)<input
          v-model.number="draft.kcal"
          type="number"
          inputmode="numeric"
          min="1"
          max="20000"
          required
      /></label>
      <div class="settings-macro-inputs">
        <label
          >Protein (g)<input
            v-model.number="draft.protein"
            type="number"
            inputmode="decimal"
            min="0"
            max="1000"
            step="any"
            required
        /></label>
        <label
          >Fat (g)<input
            v-model.number="draft.fat"
            type="number"
            inputmode="decimal"
            min="0"
            max="1000"
            step="any"
            required
        /></label>
      </div>
      <p class="muted">
        Carbs {{ carbs >= 0 ? Math.round(carbs * 10) / 10 + " g" : "—" }} ·
        calculated
      </p>
      <button
        type="submit"
        class="dashboard-primary"
        :disabled="busy || !changed || carbs < 0"
      >
        {{ busy ? "Saving…" : "Save targets" }}
      </button>
    </form>
  </section>
</template>
<style scoped>
.settings-macro-inputs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.settings-macro-inputs :is(label, input) {
  min-inline-size: 0;
  inline-size: 100%;
}
</style>
