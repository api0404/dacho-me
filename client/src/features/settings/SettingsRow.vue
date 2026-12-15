<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import type { IconName } from "../../shared/icons";
defineProps<{
  href: string;
  title: string;
  description?: string;
  icon?: IconName;
  selected?: boolean;
  compact?: boolean;
}>();
</script>

<template>
  <a
    class="settings-row"
    :class="{ 'settings-row-plain': !icon, 'settings-row-compact': compact }"
    :href="href"
    :aria-current="selected ? 'page' : undefined"
  >
    <AppIcon v-if="icon" :name="icon" :size="19" />
    <span
      ><strong v-if="icon">{{ title }}</strong
      ><template v-else>{{ title }}</template
      ><small v-if="description">{{ description }}</small></span
    >
    <AppIcon v-if="icon" name="right" :size="16" />
  </a>
</template>

<style scoped>
.settings-row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) 16px;
  align-items: center;
  gap: 12px;
  min-height: 68px;
  padding: 13px 14px;
  color: var(--text);
  text-decoration: none;
}
.settings-row + .settings-row {
  border-top: 1px solid var(--line);
}
.settings-row strong {
  font-size: 0.9rem;
  font-weight: 550;
}
.settings-row small {
  display: block;
  color: var(--muted);
  font-size: 0.82rem;
  margin-top: 3px;
  line-height: 1.4;
}
.settings-row > .app-icon:last-child {
  color: var(--muted);
}
.settings-row:active {
  background: var(--panel-hover);
}
.settings-row[aria-current="page"] {
  background: var(--accent-surface);
  color: var(--accent);
}
.settings-row:focus-visible {
  outline-offset: -2px;
}
.settings-row-plain {
  grid-template-columns: minmax(0, 1fr);
  min-height: 48px;
}
@media (min-width: 1000px) {
  .settings-row-compact {
    min-height: 56px;
    padding: 10px;
    gap: 8px;
  }
  .settings-row-compact small {
    font-size: 0.74rem;
  }
}
</style>
