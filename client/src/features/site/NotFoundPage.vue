<script setup lang="ts">
import source from "./content/not-found.html?raw";
import { useStaticPage } from "../../shared/staticPage";
const markup = useStaticPage(source, {
  title: "Missing",
  robots: "noindex,nofollow",
});
</script>
<template><div class="site-page" v-html="markup"></div></template>
