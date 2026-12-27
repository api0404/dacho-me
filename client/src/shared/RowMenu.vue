<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import AppIcon from "./mobile/AppIcon.vue";

// Rare actions for one row of a list, behind the shared "…" button.
defineProps<{ label: string }>();
const root = ref<HTMLElement>(),
  toggle = ref<HTMLButtonElement>(),
  actions = ref<HTMLElement>(),
  open = ref(false);
function outside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) open.value = false;
}
function close() {
  open.value = false;
  toggle.value?.focus({ preventScroll: true });
}
watch(open, async (value) => {
  if (!value) return document.removeEventListener("pointerdown", outside);
  document.addEventListener("pointerdown", outside);
  await nextTick();
  actions.value?.scrollIntoView({ block: "nearest" });
});
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
</script>

<template>
  <div ref="root" class="row-menu" @keydown.esc.stop="close">
    <button
      ref="toggle"
      type="button"
      class="row-menu-toggle"
      :aria-label="label"
      :aria-expanded="open"
      @click="open = !open"
    >
      <AppIcon name="more" :size="20" />
    </button>
    <div v-if="open" ref="actions" class="row-menu-actions" @click="close">
      <slot />
    </div>
  </div>
</template>

<style>
.row-menu {
  position: relative;
  flex: none;
}
.row-menu .row-menu-toggle {
  display: grid;
  place-items: center;
  inline-size: 44px;
  min-block-size: 44px;
  padding: 0;
  border-color: transparent;
  background: transparent;
  color: var(--muted);
}
.row-menu .row-menu-toggle:is(:hover, [aria-expanded="true"]) {
  border-color: var(--control);
  color: var(--text);
}
.row-menu-actions {
  position: absolute;
  inset-inline-end: 0;
  inset-block-start: 100%;
  z-index: 2;
  min-inline-size: 9rem;
  padding: 4px;
  border: 1px solid var(--control);
  border-radius: var(--dashboard-control-radius);
  background: var(--panel);
  /* Stay clear of the floating tab bar when the last row opens its menu. */
  scroll-margin-block-end: 6.5rem;
}
.row-menu .row-menu-actions button {
  display: flex;
  align-items: center;
  inline-size: 100%;
  min-block-size: 44px;
  padding: 4px 10px;
  border: 0;
  background: transparent;
  text-align: start;
}
.row-menu .row-menu-actions button:hover {
  background: var(--panel-hover);
}
.row-menu .row-menu-actions button.danger {
  color: var(--danger);
}
</style>
