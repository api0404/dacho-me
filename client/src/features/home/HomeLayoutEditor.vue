<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import type { HomeCard } from "./layout";

defineProps<{ open: boolean; cards: HomeCard[] }>();
const emit = defineEmits<{
  close: [];
  reset: [];
  change: [card: HomeCard];
  move: [from: HomeCard["id"], to: HomeCard["id"]];
}>();
</script>

<template>
  <AppSheet :open="open" title="Customize Home" class="home-layout-editor" @close="emit('close')">
    <ol class="home-layout-list">
      <li v-for="(card, index) in cards" :key="card.id">
        <label class="home-layout-visibility">
          <input type="checkbox" :checked="card.visible"
            @change="emit('change', { ...card, visible: ($event.target as HTMLInputElement).checked })" />
          {{ card.label }}
        </label>
        <div class="home-layout-controls">
          <select :aria-label="card.label + ' width'" :value="card.width"
            @change="emit('change', { ...card, width: ($event.target as HTMLSelectElement).value as HomeCard['width'] })">
            <option value="half">Half width</option>
            <option value="full">Full width</option>
          </select>
          <button type="button" :aria-label="'Move ' + card.label + ' up'" :disabled="index === 0"
            @click="emit('move', card.id, cards[index - 1].id)"><AppIcon name="up" :size="18" /></button>
          <button type="button" :aria-label="'Move ' + card.label + ' down'" :disabled="index === cards.length - 1"
            @click="emit('move', card.id, cards[index + 1].id)"><AppIcon name="down" :size="18" /></button>
        </div>
      </li>
    </ol>
    <button class="home-layout-reset" type="button" @click="emit('reset')">Restore default layout</button>
  </AppSheet>
</template>

<style scoped>
.home-layout-editor { --dialog-width: 500px; }
.home-layout-list { margin: 0; padding: 0; list-style: none; }
.home-layout-list li {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 0 12px; padding: 6px 0; border-top: 1px solid var(--line);
}
.home-layout-visibility { display: flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; }
.home-layout-visibility input { margin: 0; accent-color: var(--text); }
.home-layout-controls { display: flex; align-items: center; gap: 4px; margin-inline-start: auto; }
.home-layout-controls select { min-height: 44px; }
.home-layout-controls button { display: grid; place-items: center; width: 44px; min-height: 44px; padding: 0; }
.home-layout-controls button:disabled { opacity: .35; }
.home-layout-reset { justify-self: start; min-height: 44px; }
@media (max-width: 380px) { .home-layout-visibility { min-height: 32px; } }
</style>
