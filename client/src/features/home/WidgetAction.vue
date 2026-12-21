<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
withDefaults(
  defineProps<{
    href?: string;
    icon?: string;
    trailingIcon?: string;
    type?: "button" | "submit";
    primary?: boolean;
    quiet?: boolean;
  }>(),
  { type: "button" },
);
</script>
<template>
  <component
    :is="href ? 'a' : 'button'"
    :href="href"
    :type="href ? undefined : type"
    class="home-widget-action"
    :class="{
      'widget-action-primary dashboard-primary': primary,
      'widget-action-button': !href && !quiet,
      'widget-action-quiet': quiet,
    }"
  >
    <AppIcon v-if="icon" :name="icon" :size="16" /><slot /><AppIcon
      v-if="trailingIcon"
      :name="trailingIcon"
      :size="16"
    />
  </component>
</template>
