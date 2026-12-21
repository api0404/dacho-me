<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import type { HomeCard } from "./layout";
import { computed } from "vue";
import { moduleLabels, widgetDefinition } from "./widgetRegistry";

const props = defineProps<{ open: boolean; cards: HomeCard[] }>();
const groups = computed(() =>
  Object.entries(moduleLabels)
    .map(([module, label]) => ({
      label,
      cards: props.cards.filter(
        (card) => widgetDefinition(card.type)?.module === module,
      ),
    }))
    .filter((group) => group.cards.length),
);
const emit = defineEmits<{ close: []; add: [card: HomeCard]; reset: [] }>();
</script>

<template>
  <AppSheet :open="open" title="Add cards" @close="emit('close')">
    <div v-if="cards.length" class="home-gallery-groups">
      <section v-for="group in groups" :key="group.label">
        <h3>{{ group.label }}</h3>
        <ul class="home-card-gallery">
          <li v-for="card in group.cards" :key="card.id">
            <button type="button" @click="emit('add', card)">
              <AppIcon
                :name="widgetDefinition(card.type)?.icon || 'add'"
                :size="18"
              />
              <span
                >{{ card.label
                }}<small v-if="card.id.startsWith('new:')">
                  · Add another</small
                ></span
              >
              <AppIcon name="add" :size="16" />
            </button>
          </li>
        </ul>
      </section>
    </div>
    <p v-else class="home-note">All cards are on Home.</p>
    <button class="home-layout-reset" type="button" @click="emit('reset')">
      Restore default layout
    </button>
  </AppSheet>
</template>

<style scoped>
.home-gallery-groups {
  display: grid;
  gap: 16px;
}
.home-gallery-groups h3 {
  font-size: 0.8rem;
  color: var(--muted);
  font-weight: 550;
  margin: 0 0 6px;
}
.home-card-gallery button span {
  flex: 1;
  text-align: start;
}
.home-card-gallery button small {
  color: var(--muted);
}
.home-card-gallery {
  margin: 0;
  padding: 0;
  list-style: none;
}
.home-card-gallery li + li {
  margin-top: 6px;
}
.home-card-gallery button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
}
.home-layout-reset {
  justify-self: start;
  min-height: 44px;
}
</style>
