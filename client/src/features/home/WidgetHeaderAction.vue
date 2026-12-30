<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
/* A round button in the card header. Slot text turns it into a pill where the
   card is wide enough for it. */
defineProps<{ href: string; icon: string; label: string }>();
</script>
<template>
  <a
    :href="href"
    class="widget-header-action"
    :class="{ 'widget-header-action-text': $slots.default }"
    :aria-label="label"
    :title="label"
  >
    <AppIcon :name="icon" :size="16" /><span v-if="$slots.default"
      ><slot
    /></span>
  </a>
</template>
