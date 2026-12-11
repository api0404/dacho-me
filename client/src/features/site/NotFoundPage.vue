<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";

let robots: HTMLMetaElement | undefined;
onMounted(() => {
  document.title = "Missing";
  robots = document.createElement("meta");
  robots.name = "robots";
  robots.content = "noindex,nofollow";
  document.head.append(robots);
});
onBeforeUnmount(() => robots?.remove());
</script>

<template>
  <main class="missing-page site-frame">
    <h1>nothing here.</h1>
    <p class="code">404</p>
    <p><a href="/">back home</a></p>
  </main>
</template>

<style scoped>
.missing-page {
  max-width: 680px;
  min-height: calc(100vh - var(--site-header-height));
  display: grid;
  align-content: center;
  padding-block: 72px;
  text-align: center;
  line-height: 1.6;
}
h1 {
  margin: 0 0 8px;
  font-size: var(--page-title-size);
  font-weight: 600;
  line-height: var(--page-title-leading);
  letter-spacing: -0.02em;
}
p {
  margin: 0;
  color: var(--muted);
}
.code {
  margin-bottom: 30px;
  color: var(--faint);
  font-size: 0.98rem;
}
a {
  color: var(--muted);
  text-decoration: none;
}
a:is(:hover, :focus-visible) {
  color: var(--text);
}
</style>
