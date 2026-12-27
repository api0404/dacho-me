<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import WidgetRecordList from "./WidgetRecordList.vue";
import type { WidgetRow } from "./widgetModels";

/* Asks for the height of a short preview, then shows as many further
   exercises as fit when a taller neighboring card stretches this one. */
const props = defineProps<{ rows: WidgetRow[]; total: number }>();
const viewport = ref<HTMLElement | null>(null);
const visible = ref(props.rows.length);
const minHeight = ref(0);
const hidden = computed(() => props.total - visible.value);
const phone = matchMedia(
  "(max-width: 739px), (max-width: 1100px) and (hover: none) and (pointer: coarse)",
);
let observer: ResizeObserver | undefined;

async function fit() {
  const box = viewport.value;
  const rows = Array.from(box?.querySelectorAll("li") ?? []);
  if (!box || !rows.length || !box.clientWidth) return;
  const preview = phone.matches ? 2 : box.clientWidth <= 350 ? 3 : rows.length;
  const top = box.getBoundingClientRect().top;
  minHeight.value = Math.ceil(
    Math.max(
      ...rows
        .slice(0, preview)
        .map((row) => row.getBoundingClientRect().bottom - top),
    ),
  );
  await nextTick();
  const bottom = box.getBoundingClientRect().bottom + 0.5;
  const next = rows.findIndex(
    (row) => row.getBoundingClientRect().bottom > bottom,
  );
  visible.value = next < 0 ? rows.length : next;
}
onMounted(() => {
  observer = new ResizeObserver(() => void fit());
  if (viewport.value) {
    observer.observe(viewport.value);
    observer.observe(viewport.value.firstElementChild!);
  }
  void fit();
});
watch(
  () => props.rows,
  async () => {
    await nextTick();
    void fit();
  },
);
onBeforeUnmount(() => observer?.disconnect());
</script>
<template>
  <div
    ref="viewport"
    class="widget-workout-viewport"
    :style="{ minBlockSize: minHeight + 'px' }"
  >
    <WidgetRecordList :rows="rows" :visible="visible" kind="workout" />
  </div>
  <p v-if="hidden > 0" class="widget-workout-more">
    +{{ hidden }} more {{ hidden === 1 ? "exercise" : "exercises" }}
  </p>
</template>
