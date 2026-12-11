<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
const emit = defineEmits<{ toggle: [open: boolean] }>();
defineProps<{
  label: string;
  icon: string;
  value?: string;
  description?: string;
}>();
</script>
<template>
  <details
    class="places-disclosure"
    @toggle="emit('toggle', ($event.currentTarget as HTMLDetailsElement).open)"
  >
    <summary class="places-row">
      <AppIcon :name="icon" :size="19" class="places-row-icon" />
      <span class="places-row-label"
        ><strong>{{ label }}</strong
        ><small v-if="description">{{ description }}</small></span
      >
      <span v-if="value" class="places-row-value">{{ value }}</span>
      <AppIcon name="right" :size="16" class="places-chevron" />
    </summary>
    <div class="places-disclosure-body"><slot /></div>
  </details>
</template>
