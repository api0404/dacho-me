<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { searchMatches, type Food } from "../nutrition/types";
import {
  DEFAULT_QUICK_FOODS,
  MAX_QUICK_FOODS,
  type QuickFoodChoice,
} from "./layout";
import { chosenFoods, quickFoods } from "./quickFood";
const choice = defineModel<QuickFoodChoice>();
const props = defineProps<{ foods?: Food[] }>();
const root = ref<HTMLElement>();
const query = ref("");
const source = computed(() => choice.value?.source ?? "most-logged");
const count = computed(() => choice.value?.count ?? DEFAULT_QUICK_FOODS);
const ids = computed(() => choice.value?.foodIds ?? []);
const listed = computed(() => {
  const names = new Map(props.foods?.map((food) => [food.id, food.name]));
  return ids.value.map((id) => ({
    id,
    name: names.get(id) ?? (props.foods ? "Deleted food" : "Loading…"),
  }));
});
const full = computed(() => ids.value.length >= MAX_QUICK_FOODS);
/** Without a search, the foods logged most that are not in the list yet. */
const matches = computed(() => {
  const open = (props.foods ?? []).filter(
    (food) => food.unit && !ids.value.includes(food.id),
  );
  const text = query.value.trim();
  return text
    ? quickFoods(
        // Every match counts here, also foods that were never logged.
        open
          .filter((food) => searchMatches(food, text))
          .map((food) => ({ ...food, favorite: true })),
        8,
      )
    : quickFoods(open, 5);
});
function change(next: Partial<QuickFoodChoice>) {
  choice.value = { source: source.value, ...choice.value, ...next };
}
function setSource(next: QuickFoodChoice["source"]) {
  // A new list starts with the foods the card shows now.
  change({
    source: next,
    ...(next === "fixed" && !ids.value.length
      ? {
          foodIds: chosenFoods(props.foods ?? [], choice.value).map(
            (food) => food.id,
          ),
        }
      : {}),
  });
}
function add(id: string) {
  if (full.value) return;
  change({ foodIds: [...ids.value, id] });
  query.value = "";
}
const focus = (selector: string) =>
  void nextTick(() =>
    root.value?.querySelector<HTMLElement>(selector)?.focus(),
  );
function remove(index: number) {
  const left = ids.value.filter((_, item) => item !== index);
  change({ foodIds: left });
  // Not the search field: on a phone that would open the keyboard every time.
  const next = left[Math.min(index, left.length - 1)];
  focus(
    next
      ? `[data-food="${CSS.escape(next)}"] button:last-child`
      : "input:checked",
  );
}
function move(index: number, by: number) {
  const next = [...ids.value];
  const [moved] = next.splice(index, 1);
  next.splice(index + by, 0, moved);
  change({ foodIds: next });
  // Follow the food, so that it can be moved again.
  focus(
    `[data-food="${CSS.escape(moved)}"] button:not(:disabled)${
      index + by === 0 || index + by === next.length - 1
        ? ""
        : `[data-move="${by}"]`
    }`,
  );
}
</script>
<template>
  <div ref="root" class="quick-food-settings">
    <fieldset>
      <legend>Foods</legend>
      <label
        ><input
          type="radio"
          name="quick-food-source"
          :checked="source === 'most-logged'"
          @change="setSource('most-logged')"
        />
        Most logged</label
      >
      <label
        ><input
          type="radio"
          name="quick-food-source"
          :checked="source === 'fixed'"
          @change="setSource('fixed')"
        />
        Fixed list</label
      >
    </fieldset>
    <label v-if="source === 'most-logged'" class="quick-food-count">
      Number of foods
      <select
        :value="count"
        @change="
          change({
            count: Number(($event.target as HTMLSelectElement).value),
          })
        "
      >
        <option v-for="number in MAX_QUICK_FOODS" :key="number" :value="number">
          {{ number }}
        </option>
      </select>
      <span class="home-note"
        >Counted over the last 30 days. Favorites fill places that are
        left.</span
      >
    </label>
    <template v-else>
      <ol v-if="listed.length" aria-label="Foods in your list">
        <li v-for="(food, index) in listed" :key="food.id" :data-food="food.id">
          <span>{{ food.name }}</span>
          <button
            type="button"
            data-move="-1"
            :aria-label="'Move ' + food.name + ' up'"
            :disabled="index === 0"
            @click="move(index, -1)"
          >
            <AppIcon name="up" :size="18" />
          </button>
          <button
            type="button"
            data-move="1"
            :aria-label="'Move ' + food.name + ' down'"
            :disabled="index === listed.length - 1"
            @click="move(index, 1)"
          >
            <AppIcon name="down" :size="18" />
          </button>
          <button
            type="button"
            :aria-label="'Remove ' + food.name"
            @click="remove(index)"
          >
            <AppIcon name="close" :size="18" />
          </button>
        </li>
      </ol>
      <p v-else class="home-note">
        Your list is empty. The card shows the most logged foods until you add
        one.
      </p>
      <p v-if="full" class="home-note">
        The list is full with {{ MAX_QUICK_FOODS }} foods. Remove one to add
        another.
      </p>
      <template v-else>
        <input
          v-model="query"
          type="search"
          autocomplete="off"
          placeholder="Search foods to add"
          aria-label="Search foods to add"
        />
        <ul v-if="matches.length" aria-label="Foods to add">
          <li v-for="food in matches" :key="food.id">
            <button type="button" @click="add(food.id)">
              <AppIcon name="add" :size="18" /><span>{{ food.name }}</span>
            </button>
          </li>
        </ul>
        <p v-else-if="query.trim()" class="home-note" role="status">
          No food matches. New foods are created in Nutrition.
        </p>
      </template>
    </template>
  </div>
</template>
<style>
.quick-food-settings {
  display: grid;
  gap: 12px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}
.quick-food-settings fieldset {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 24px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.quick-food-settings legend {
  padding: 0;
}
.home-context-settings .quick-food-settings fieldset > label {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
}
.quick-food-settings :is(ol, ul) {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.quick-food-settings li {
  display: flex;
  align-items: center;
  min-width: 0;
}
.quick-food-settings ol > li + li {
  border-top: 1px solid var(--line);
}
.quick-food-settings li span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.quick-food-settings li button {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
}
.quick-food-settings ul button {
  display: flex;
  flex: 1;
  gap: 10px;
  width: auto;
  color: var(--text);
  text-align: left;
}
.quick-food-settings input[type="search"] {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
}
</style>
