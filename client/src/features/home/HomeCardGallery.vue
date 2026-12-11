<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import type { HomeCard } from "./layout";

defineProps<{ open: boolean; cards: HomeCard[] }>();
const emit = defineEmits<{ close: []; add: [card: HomeCard]; reset: [] }>();
</script>

<template>
  <AppSheet :open="open" title="Add cards" @close="emit('close')">
    <ul v-if="cards.length" class="home-card-gallery">
      <li v-for="card in cards" :key="card.id">
        <button type="button" @click="emit('add', card)">
          <AppIcon name="add" :size="18" />{{ card.label }}
        </button>
      </li>
    </ul>
    <p v-else class="home-note">All cards are on Home.</p>
    <button class="home-layout-reset" type="button" @click="emit('reset')">
      Restore default layout
    </button>
  </AppSheet>
</template>

<style scoped>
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
