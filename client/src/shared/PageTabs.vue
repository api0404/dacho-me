<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { locationUrl } from "./navigation";
defineProps<{ label: string }>();
const nav = ref<HTMLElement>();
let observer: ResizeObserver | undefined;
function measure() {
  nav.value
    ?.closest("main")
    ?.style.setProperty(
      "--page-tabs-height",
      nav.value.getBoundingClientRect().height + "px",
    );
}
function reveal() {
  void nextTick(() => {
    const selected = nav.value?.querySelector<HTMLElement>("[aria-current]");
    if (!selected || !nav.value) return;
    const item = selected.getBoundingClientRect(),
      box = nav.value.getBoundingClientRect();
    if (item.left < box.left) nav.value.scrollLeft -= box.left - item.left + 8;
    else if (item.right > box.right)
      nav.value.scrollLeft += item.right - box.right + 8;
  });
}
watch(locationUrl, reveal, { flush: "post" });
onMounted(() => {
  measure();
  observer = new ResizeObserver(measure);
  if (nav.value) observer.observe(nav.value);
  reveal();
  window.addEventListener("resize", reveal);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  nav.value?.closest("main")?.style.removeProperty("--page-tabs-height");
  window.removeEventListener("resize", reveal);
});
</script>
<template>
  <nav ref="nav" class="page-subhead page-tabs" :aria-label="label">
    <slot />
  </nav>
</template>
