<script setup lang="ts">
import WidgetAction from "./WidgetAction.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
defineProps<{
  title: string;
  description?: string;
  icon?: string;
  action?: string;
}>();
defineEmits<{ action: [] }>();
</script>
<template>
  <div class="widget-state" role="status">
    <AppIcon :name="icon || 'history'" :size="26" />
    <strong>{{ title }}</strong>
    <p v-if="description">{{ description }}</p>
    <WidgetAction
      v-if="action"
      trailing-icon="right"
      @click="$emit('action')"
      >{{ action }}</WidgetAction
    >
  </div>
</template>
