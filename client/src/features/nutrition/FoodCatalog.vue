<script setup lang="ts">
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import FoodDiscovery from "./FoodDiscovery.vue";
import { fmt, kcal, type Food } from "./types";
/** The personal foods. Selecting one opens its editor. */
defineProps<{
  foods: Food[];
  categories: string[];
  total: number;
  loading: boolean;
  loaded: boolean;
}>();
const emit = defineEmits<{
  select: [food: Food];
  create: [name?: string];
  discovered: [food: Food, amount: number | null, date?: string];
}>();
const search = defineModel<string>("search", { required: true });
const category = defineModel<string>("category", { required: true });
const favorites = defineModel<boolean>("favorites", { required: true });
const sources: Record<string, string> = {
  Etikett: "Verified label",
  Standardwert: "Standard reference",
  Schätzung: "Estimate",
};
const origin = (food: Food) =>
  [
    food.category,
    food.favorite ? "Favorite" : "",
    food.snack ? "Snack" : "",
    sources[food.source] ?? "Source unspecified",
  ]
    .filter(Boolean)
    .join(" · ");
</script>
<template>
  <section class="dashboard-panel food-catalog" aria-labelledby="foods-heading">
    <header class="dashboard-panel-header">
      <SectionHeading heading-id="foods-heading" title="Food catalog"
        ><button type="button" @click="emit('create')">
          Add food
        </button></SectionHeading
      >
      <div class="food-catalog-filters">
        <label
          ><span class="visually-hidden">Search foods</span
          ><input
            v-model="search"
            class="nutrition-search"
            type="search"
            placeholder="Food, brand, or barcode"
            maxlength="120"
        /></label>
        <label
          ><span class="visually-hidden">Category</span
          ><select v-model="category">
            <option value="">All categories</option>
            <option v-for="item in categories" :key="item">
              {{ item }}
            </option>
          </select></label
        >
        <label class="check"
          ><input v-model="favorites" type="checkbox" />Favorites</label
        >
      </div>
    </header>
    <LoadingSkeleton
      v-if="loading && !loaded"
      class="dashboard-inset"
      label="Loading foods…"
    />
    <p v-else-if="loaded && !foods.length" class="nutrition-panel-empty">
      {{ total ? "No foods match these filters." : "No foods yet." }}
    </p>
    <ul v-if="foods.length">
      <li v-for="food in foods" :key="food.id">
        <button type="button" class="food-row" @click="emit('select', food)">
          <span class="visually-hidden">Edit </span>
          <span class="food-row-name">
            <strong
              >{{ food.name }}
              <span v-if="food.brand">{{ food.brand }}</span></strong
            >
            <small>
              <b>{{ kcal(food.macros.kcal) }} kcal</b> · P
              {{ fmt(food.macros.protein) }} · C {{ fmt(food.macros.carbs) }} ·
              F {{ fmt(food.macros.fat) }}
              <span>/ 100 {{ food.unit ?? "—" }}</span>
            </small>
          </span>
          <small class="food-row-origin">{{ origin(food) }}</small>
        </button>
      </li>
    </ul>
    <FoodDiscovery
      :query="search"
      @imported="(...values) => emit('discovered', ...values)"
      @custom="emit('create', search)"
    />
  </section>
</template>
<style scoped>
.food-catalog-filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 14px;
}
.food-catalog-filters > label:first-child {
  grid-column: 1 / -1;
}
.food-catalog-filters select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  font-size: 16px;
}
.food-catalog-filters .check {
  min-height: 44px;
}
.food-catalog > ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.food-catalog li {
  border-top: 1px solid var(--line);
}
.food-catalog .food-row {
  display: flex;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 0 var(--dashboard-panel-padding) 0 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
}
.food-catalog .food-row:focus-visible {
  outline-offset: -2px;
}
@media (hover: hover) {
  .food-catalog .food-row:hover {
    background: var(--panel-hover);
  }
}
.food-row strong > span {
  color: var(--muted);
  font-size: 0.87rem;
  font-weight: 450;
}
.food-row b {
  color: var(--text);
  font-weight: 550;
}
.food-row small > span {
  white-space: nowrap;
}
@media (max-width: 359px) {
  .food-row small {
    font-size: 0.79rem;
  }
}
/* On a phone these stand in the editor. */
.food-row-origin {
  display: none;
}
@media (min-width: 740px) {
  .food-catalog-filters {
    grid-template-columns: minmax(0, 1fr) minmax(0, 240px) auto;
  }
  .food-catalog-filters > label:first-child {
    grid-column: auto;
  }
  .food-row-origin {
    display: block;
    max-width: 45%;
    color: var(--muted);
    font-size: 0.82rem;
    text-align: end;
  }
}
</style>
