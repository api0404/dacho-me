<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import {
  fmt,
  kcal,
  macroLabels,
  type Food,
  type FoodComponents,
} from "./types";

/** Which reference foods the vitamins and minerals of a food come from. */
const props = defineProps<{ food: Food }>();
const data = ref<FoodComponents>();
const loading = ref(false);
const error = ref("");
async function load() {
  loading.value = true;
  error.value = "";
  try {
    data.value = await apiJson<FoodComponents>(
      "/nutrition/foods/" + encodeURIComponent(props.food.id) + "/components",
    );
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Components are unavailable.";
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const mapping = computed(() => data.value?.mapping);
const statuses = { estimated: "Estimated", verified: "Verified" } as const;
const notes = computed(() => {
  const link = mapping.value;
  if (!data.value) return [];
  if (!link)
    return ["No components yet, so this food is not counted in Nutrients."];
  const result: string[] = [];
  if (!link.components.length)
    result.push(
      "Checked: this food adds no vitamins, minerals or fatty acids.",
    );
  if (link.unit !== props.food.unit)
    result.push(
      `The components are set per 100 ${link.unit}, but this food is ` +
        (props.food.unit
          ? `now measured in ${props.food.unit}`
          : "saved without a unit") +
        ". New entries are not counted in Nutrients until the components are updated.",
    );
  const missing = link.components.filter(({ name }) => name === null).length;
  if (missing)
    result.push(
      (missing === 1 ? "One component is" : missing + " components are") +
        " missing from the current BLS release, so the nutrients of this food are " +
        (missing === link.components.length
          ? "unknown."
          : "only partly known."),
    );
  const differences = data.value.macroWarnings.map(
    ({ macro, food, components }) =>
      macro === "kcal"
        ? `${kcal(components)} instead of ${kcal(food)} kcal`
        : `${fmt(components)} instead of ${fmt(food)} g ${macroLabels[macro].toLowerCase()}`,
  );
  if (differences.length)
    result.push(
      `The components do not match the values saved for this food. Per 100 ${link.unit} they add up to ${differences.join(", ")}.`,
    );
  return result;
});
</script>

<template>
  <section
    class="food-composition page-section-flush"
    aria-labelledby="food-composition-heading"
  >
    <header>
      <h4 id="food-composition-heading">Components</h4>
      <span v-if="mapping">{{ statuses[mapping.status] }}</span>
    </header>
    <LoadingSkeleton
      v-if="loading && !data"
      :count="2"
      label="Loading components…"
    />
    <p v-else-if="error" class="food-composition-error" role="alert">
      <span>Components could not be loaded. You can still edit this food.</span>
      <button type="button" :disabled="loading" @click="load">Retry</button>
    </p>
    <p v-for="note in notes" :key="note">{{ note }}</p>
    <template v-if="mapping?.components.length">
      <p class="food-composition-basis">
        Per 100 {{ mapping.unit }}, for vitamins, minerals and fatty acids
      </p>
      <ul>
        <li v-for="part in mapping.components" :key="part.code">
          <span lang="de"
            ><strong v-if="part.name">{{ part.name }}</strong
            ><strong v-else lang="en">Not in the current BLS release</strong
            >&#32;<small>{{ part.code }}</small></span
          >
          <b>{{ fmt(part.grams, 2) }} g</b>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.food-composition {
  min-width: 0;
  padding-block: 12px;
  border-block: 1px solid var(--line);
}
.food-composition header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.food-composition h4 {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 550;
}
.food-composition :is(header span, p, small) {
  color: var(--muted);
  font-size: 0.82rem;
  line-height: 1.4;
}
.food-composition p {
  margin: 6px 0 0;
}
.food-composition-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.food-composition-error button {
  flex: none;
  min-height: 44px;
}
.food-composition ul {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}
.food-composition li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding-block: 8px;
}
.food-composition li + li {
  border-top: 1px solid var(--line);
}
.food-composition li > span {
  min-width: 0;
  hyphens: auto;
  overflow-wrap: anywhere;
}
.food-composition :is(strong, b) {
  font-size: 0.9rem;
  font-weight: 550;
  line-height: 1.35;
}
.food-composition b {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.food-composition small {
  white-space: nowrap;
}
</style>
