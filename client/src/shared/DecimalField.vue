<script setup lang="ts">
import { ref, watch } from "vue";
import { decimalValue } from "./decimal";
const props = defineProps<{
  modelValue: number | null;
  min?: string | number;
  max?: string | number;
}>();
const emit = defineEmits<{ "update:modelValue": [number | null] }>();
const value = ref(props.modelValue == null ? "" : String(props.modelValue));
watch(
  () => props.modelValue,
  (next) => {
    if (decimalValue(value.value) !== next)
      value.value = next == null ? "" : String(next);
  },
);
function input(event: Event) {
  const target = event.target as HTMLInputElement;
  value.value = target.value;
  const number = decimalValue(value.value);
  const valid =
    number != null &&
    (props.min == null || number >= Number(props.min)) &&
    (props.max == null || number <= Number(props.max));
  target.setCustomValidity(
    value.value && !valid ? "Enter a number within the allowed range." : "",
  );
  emit("update:modelValue", number);
}
function step(event: KeyboardEvent, direction: number) {
  event.preventDefault();
  const next = Math.max(
    Number(props.min ?? 0),
    Math.min(
      Number(props.max ?? Infinity),
      (decimalValue(value.value) ?? 0) + direction,
    ),
  );
  value.value = String(next);
  emit("update:modelValue", next);
}
</script>
<template>
  <input
    type="text"
    role="spinbutton"
    inputmode="decimal"
    :value="value"
    :aria-valuenow="modelValue ?? undefined"
    :aria-valuemin="min == null ? undefined : Number(min)"
    :aria-valuemax="max == null ? undefined : Number(max)"
    pattern="[0-9]*[.,]?[0-9]+"
    @input="input"
    @keydown.up="step($event, 1)"
    @keydown.down="step($event, -1)"
  />
</template>
