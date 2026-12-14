<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
defineProps<{title:string;description?:string;icon?:string;action?:string}>();
defineEmits<{action:[]}>();
</script>
<template>
  <div class="widget-state" role="status">
    <AppIcon :name="icon||'history'" :size="26"/>
    <strong>{{title}}</strong>
    <p v-if="description">{{description}}</p>
    <button v-if="action" type="button" @click="$emit('action')">{{action}}<AppIcon name="right" :size="15"/></button>
  </div>
</template>
