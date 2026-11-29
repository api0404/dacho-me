<script setup lang="ts">
import { nextTick, onMounted } from "vue";
import markup from "./template.html?raw";
import { mountAtlas } from "./controller";
import "./atlas.css";

onMounted(async () => {
  document.title = "Atlas";
  document.body.className = "project-browser-open atlas-surface";
  await nextTick();
  mountAtlas();
});
</script>

<template><div class="atlas-page" v-html="markup"></div></template>
