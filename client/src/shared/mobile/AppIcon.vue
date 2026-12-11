<script setup lang="ts">
import { icons, type IconName } from "../icons";
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 22 });
</script>
<template>
  <component
    :is="icons[name as IconName] || icons.more"
    class="app-icon"
    :size="size"
    :stroke-width="1.8"
    aria-hidden="true"
    focusable="false"
  />
</template>
