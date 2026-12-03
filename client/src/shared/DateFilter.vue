<script setup lang="ts" generic="T extends string | number">
import AppIcon from "./mobile/AppIcon.vue";
const props = defineProps<{ modelValue: T; label: string; max?: string; options?: { value: T; label: string }[] }>();
const emit = defineEmits<{ 'update:modelValue': [value: T] }>();
function change(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  emit('update:modelValue', props.options?.find(option => String(option.value) === value)?.value ?? value as T);
}
</script>
<template>
  <label class="date-filter"><AppIcon v-if="options" name="calendar" :size="17" /><span class="visually-hidden">{{ label }}</span>
    <select v-if="options" :value="modelValue" :aria-label="label" @change="change"><option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option></select>
    <input v-else type="date" :value="modelValue" :max="max" :aria-label="label" @change="change">
  </label>
</template>
<style>
.dashboard-page .date-filter { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; overflow: clip; padding: 0 8px; min-height: var(--toolbar-control-height, 44px); border: 1px solid var(--line); border-radius: var(--control-radius); background: var(--panel); color: var(--text); }
.page-toolbar .date-filter { inline-size: var(--toolbar-control-width); }
.date-filter > .app-icon { flex: none; color: var(--muted); }
.dashboard-page .date-filter :is(input, select) { width: 100%; min-width: 0; max-width: 100%; min-height: calc(var(--toolbar-control-height, 44px) - 2px); margin: 0; padding: 6px 0; border: 0; border-radius: 0; background: transparent; color: var(--text); font: inherit; font-size: 16px; }
.dashboard-page .date-filter input { appearance: none; }
.date-filter input::-webkit-date-and-time-value { min-inline-size: 0; text-align: start; }
.date-filter:focus-within { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
</style>
