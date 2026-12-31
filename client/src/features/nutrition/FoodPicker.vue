<script setup lang="ts">
import { computed, ref } from "vue";
import { loggable, searchMatches, type Food } from "./types";

/** Finds one food of the personal catalog by typing. */
const props = defineProps<{ label: string; foods: Food[] }>();
const emit = defineEmits<{ select: [food: Food] }>();
const search = ref("");
const matches = computed(() =>
  search.value.trim()
    ? props.foods
        .filter((food) => loggable(food) && searchMatches(food, search.value))
        .slice(0, 6)
    : [],
);
function select(food: Food) {
  search.value = "";
  emit("select", food);
}
</script>
<template>
  <div class="food-picker">
    <label
      >{{ label
      }}<input
        v-model="search"
        class="nutrition-search"
        type="search"
        placeholder="Food, brand, or barcode"
        maxlength="120"
        @keydown.enter.prevent="matches[0] && select(matches[0])"
    /></label>
    <ul v-if="matches.length">
      <li v-for="food in matches" :key="food.id">
        <button type="button" @click="select(food)">
          {{ food.name }} <small v-if="food.brand">{{ food.brand }}</small>
        </button>
      </li>
    </ul>
    <p v-else-if="search.trim()" role="status">
      No matching personal foods. Add new ones in Foods first.
    </p>
  </div>
</template>
<style scoped>
.food-picker {
  min-width: 0;
}
.food-picker ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.food-picker li + li {
  border-top: 1px solid var(--line);
}
.nutrition-tracker .food-picker button {
  width: 100%;
  min-height: 44px;
  padding-inline: 4px;
  border: 0;
  background: transparent;
  text-align: start;
  overflow-wrap: anywhere;
}
.food-picker small,
.nutrition-tracker .food-picker p {
  color: var(--muted);
}
.nutrition-tracker .food-picker p {
  margin: 8px 0 0;
  font-size: 0.88rem;
}
</style>
