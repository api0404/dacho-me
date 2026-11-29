<script setup lang="ts">
import { nextTick, onMounted, onUnmounted } from "vue";
import template from "./template.html?raw";
import { mountLibrary } from "./controller";
import "./library.css";
import "./files-layout.css";

let dispose: (() => void) | undefined;
onUnmounted(() => dispose?.());

onMounted(async () => {
  document.title = "Files";
  document.body.className = "app-surface";
  await nextTick();
  dispose = mountLibrary();
});
</script>

<template><div class="library-page dashboard-page" v-html="template"></div></template>
