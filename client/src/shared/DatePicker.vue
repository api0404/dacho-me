<script setup lang="ts">
import AppIcon from "./mobile/AppIcon.vue";
import "./date-controls.css";

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  modelValue: string;
  label?: string;
  toolbar?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

function update(event: Event) {
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}
</script>

<template>
  <span class="date-filter" :class="{ 'date-filter-toolbar': props.toolbar }">
    <AppIcon name="calendar" :size="17" />
    <input
      class="date-control-input"
      type="date"
      :value="modelValue"
      :aria-label="label"
      v-bind="$attrs"
      @change="update"
    />
  </span>
</template>
