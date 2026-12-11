<script setup lang="ts">
import DatePicker from "./DatePicker.vue";

withDefaults(
  defineProps<{
    from: string;
    to: string;
    fromLabel?: string;
    toLabel?: string;
    fromAriaLabel?: string;
    toAriaLabel?: string;
    min?: string;
    max?: string;
    required?: boolean;
    disabled?: boolean;
    ordered?: boolean;
  }>(),
  { fromLabel: "From", toLabel: "Through", ordered: true },
);
const emit = defineEmits<{
  "update:from": [value: string];
  "update:to": [value: string];
}>();
</script>

<template>
  <!-- Two roots intentionally participate in the caller's existing responsive grid. -->
  <label
    >{{ fromLabel
    }}<DatePicker
      :model-value="from"
      :label="fromAriaLabel"
      :min="min"
      :max="max"
      :required="required"
      :disabled="disabled"
      @update:model-value="emit('update:from', $event)"
  /></label>
  <label
    >{{ toLabel
    }}<DatePicker
      :model-value="to"
      :label="toAriaLabel"
      :min="ordered && from ? from : min"
      :max="max"
      :required="required"
      :disabled="disabled"
      @update:model-value="emit('update:to', $event)"
  /></label>
</template>
