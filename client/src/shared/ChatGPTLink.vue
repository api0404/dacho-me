<script setup lang="ts">
import { ref } from "vue";
import AppIcon from "./mobile/AppIcon.vue";
const ios =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const attempted = ref(false);
</script>
<template>
  <a
    :href="ios ? 'com.openai.chat://chatgpt.com' : 'https://chatgpt.com/'"
    :target="ios ? undefined : '_blank'"
    rel="noopener noreferrer external"
    @click="attempted = ios"
    >Open ChatGPT <AppIcon name="external" :size="16"
  /></a>
  <a
    v-if="attempted"
    href="https://chatgpt.com/"
    target="_blank"
    rel="noopener noreferrer"
    >Open in browser <AppIcon name="external" :size="16"
  /></a>
</template>
