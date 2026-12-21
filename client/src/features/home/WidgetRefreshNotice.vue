<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import WidgetAction from "./WidgetAction.vue";
defineProps<{ message: string; busy?: boolean; title?: string }>();
defineEmits<{ retry: [] }>();
</script>
<template>
  <div class="widget-refresh-notice" role="status">
    <AppIcon name="warning" :size="16" />
    <p>{{ message }}</p>
    <WidgetAction
      :disabled="busy"
      :aria-label="title ? 'Retry ' + title : 'Retry'"
      @click="$emit('retry')"
      >Retry</WidgetAction
    >
  </div>
</template>
