<script setup lang="ts">
defineProps<{
  value?: string;
  unit?: string;
  label?: string;
  delta?: string;
  context?: string;
  textValue?: boolean;
  large?: boolean;
  compact?: boolean;
  secondary?: boolean;
}>();
</script>
<template>
  <div class="widget-metric">
    <p v-if="label" class="widget-metric-label">{{ label }}</p>
    <p
      class="home-number widget-metric-value"
      :class="{
        'widget-text-value': textValue,
        'widget-metric-large': large,
        'widget-metric-compact': compact,
        'widget-metric-secondary': secondary,
      }"
    >
      <span class="widget-metric-amount">{{ value ?? "—" }}</span>
      <small v-if="unit && value && value !== '—'">{{ unit }}</small>
    </p>
    <div v-if="delta || context" class="widget-metric-context">
      <strong v-if="delta">{{ delta }}</strong><span v-if="context">{{
        context
      }}</span>
    </div>
  </div>
</template>
