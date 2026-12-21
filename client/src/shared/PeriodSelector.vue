<script setup lang="ts" generic="T extends string | number">
import AppIcon from "./mobile/AppIcon.vue";
import "./date-controls.css";

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  modelValue: T;
  label: string;
  options: { value: T; label: string }[];
  toolbar?: boolean;
  compact?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: T] }>();

function change(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  const option = props.options.find((option) => String(option.value) === value);
  if (option) emit("update:modelValue", option.value);
}
</script>

<template>
  <span
    class="date-filter"
    :class="{ 'date-filter-toolbar': toolbar, 'date-filter-compact': compact }"
  >
    <AppIcon v-if="!compact" name="calendar" :size="17" />
    <select
      class="date-control-input"
      :value="modelValue"
      :aria-label="label"
      v-bind="$attrs"
      @change="change"
    >
      <option
        v-for="option in options"
        :key="option.value"
        :value="option.value"
      >
        {{ option.label }}
      </option>
    </select>
  </span>
</template>
