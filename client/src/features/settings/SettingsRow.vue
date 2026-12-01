<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import type { IconName } from "../../shared/icons";
defineProps<{ href: string; title: string; description?: string; icon: IconName; selected?: boolean }>();
</script>
<template><a class="settings-row" :href="href" :aria-current="selected ? 'page' : undefined"><AppIcon :name="icon" :size="19" /><span><strong>{{ title }}</strong><small v-if="description">{{ description }}</small></span><AppIcon name="right" :size="16" /></a></template>
