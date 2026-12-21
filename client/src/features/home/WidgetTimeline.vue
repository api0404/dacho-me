<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
const props = defineProps<{
  events: { label: string; value: string; secondary?: string }[];
  expanded?: boolean;
}>();
const viewport = ref<HTMLElement | null>(null);
const list = ref<HTMLOListElement | null>(null);
const visible = ref(1);
let observer: ResizeObserver | undefined;
function fit() {
  if (props.expanded) {
    visible.value = props.events.length;
    return;
  }
  if (!viewport.value || !list.value) return;
  const bottom = viewport.value.getBoundingClientRect().bottom;
  const rows = Array.from(list.value.children);
  visible.value = rows.filter(
    (row) => row.getBoundingClientRect().bottom <= bottom + 0.5,
  ).length;
}
onMounted(() => {
  observer = new ResizeObserver(fit);
  if (viewport.value) observer.observe(viewport.value);
  if (list.value) observer.observe(list.value);
  fit();
});
watch(
  () => [props.events, props.expanded],
  async () => {
    await nextTick();
    fit();
  },
);
onBeforeUnmount(() => observer?.disconnect());
</script>
<template>
  <div
    ref="viewport"
    class="widget-timeline-viewport"
    :class="{ 'widget-timeline-expanded': expanded }"
  >
    <ol ref="list" class="widget-timeline" aria-label="Recent recorded visits">
      <li
        v-for="(event, index) in events"
        :key="index"
        :class="{
          'widget-timeline-hidden': index >= visible,
          'widget-timeline-last': index === visible - 1,
        }"
        :aria-hidden="index >= visible ? true : undefined"
      >
        <span class="widget-timeline-marker" aria-hidden="true" />
        <div class="widget-timeline-copy">
          <strong :title="event.label">{{ event.label }}</strong>
          <span :title="event.value">{{ event.value }}</span>
          <small v-if="event.secondary">{{ event.secondary }}</small>
        </div>
      </li>
    </ol>
  </div>
</template>
