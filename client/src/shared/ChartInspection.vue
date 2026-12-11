<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
  chartKeyIndex,
  nearestChartPoint,
  type ChartPoint,
} from "./chart-inspection";

const props = defineProps<{
  points: readonly ChartPoint[];
  label: string;
  plotSelector?: string;
}>();
const root = ref<HTMLElement>();
const active = ref<number | null>(null);
const geometry = ref({
  x: 0,
  top: 0,
  height: 0,
  y: undefined as number | undefined,
  width: 0,
});
const current = computed(() =>
  active.value === null ? undefined : props.points[active.value],
);
const tooltip = ref<HTMLElement>();
const tooltipWidth = ref(0);
let resize: ResizeObserver | undefined;

function coordinates() {
  const element = root.value;
  if (!element) return null;
  const outer = element.getBoundingClientRect();
  const plot = (
    props.plotSelector ? element.querySelector(props.plotSelector) : element
  )?.getBoundingClientRect();
  if (!plot || !plot.width || !plot.height) return null;
  const anchors = Array.from(
    element.querySelectorAll<HTMLElement>("[data-chart-position]"),
  );
  const positions = props.points.map((point, index) => {
    const anchor = anchors
      .find((item) => item.dataset.chartPosition === String(index))
      ?.getBoundingClientRect();
    return {
      x:
        (anchor
          ? anchor.left + anchor.width / 2
          : plot.left + point.x * plot.width) - outer.left,
      y:
        point.y === undefined
          ? undefined
          : plot.top - outer.top + point.y * plot.height,
    };
  });
  return { outer, plot, positions };
}
function select(index: number | null) {
  if (index === null || !props.points[index]) {
    active.value = null;
    return;
  }
  const layout = coordinates();
  if (!layout) {
    active.value = null;
    return;
  }
  const position = layout.positions[index];
  geometry.value = {
    ...position,
    top: layout.plot.top - layout.outer.top,
    height: layout.plot.height,
    width: layout.outer.width,
  };
  active.value = index;
}
function pointer(event: PointerEvent) {
  if (
    event.pointerType === "touch" &&
    event.type === "pointermove" &&
    !event.buttons
  )
    return;
  const layout = coordinates();
  if (!layout) return;
  select(
    nearestChartPoint(
      layout.positions,
      event.clientX - layout.outer.left,
      event.clientY - layout.outer.top,
    ),
  );
}
function leave(event: PointerEvent) {
  if (event.pointerType !== "touch") select(null);
}
function keydown(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key))
    return;
  if (event.key !== "Escape") event.preventDefault();
  select(chartKeyIndex(event.key, active.value, props.points.length));
}
function outside(event: PointerEvent) {
  if (event.target instanceof Node && !root.value?.contains(event.target))
    select(null);
}
const tooltipLeft = computed(() => {
  const half = Math.min(tooltipWidth.value / 2, geometry.value.width / 2);
  return Math.max(
    half,
    Math.min(geometry.value.width - half, geometry.value.x),
  );
});
watch(
  current,
  () => {
    tooltipWidth.value = tooltip.value?.offsetWidth ?? 0;
  },
  { flush: "post" },
);
watch(
  () => props.points,
  () => select(active.value),
  { flush: "post" },
);
onMounted(() => {
  document.addEventListener("pointerdown", outside);
  resize = new ResizeObserver(() => select(active.value));
  if (root.value) resize.observe(root.value);
});
onUnmounted(() => {
  document.removeEventListener("pointerdown", outside);
  resize?.disconnect();
});
</script>

<template>
  <div
    ref="root"
    class="chart-inspection"
    :tabindex="points.length ? 0 : undefined"
    role="group"
    :aria-label="label + '. Use arrow keys to inspect data points.'"
    @pointerdown="pointer"
    @pointermove="pointer"
    @pointerleave="leave"
    @pointercancel="select(null)"
    @keydown="keydown"
    @blur="select(null)"
  >
    <slot />
    <template v-if="current">
      <span
        class="chart-inspection-guide"
        aria-hidden="true"
        :style="{
          left: geometry.x + 'px',
          top: geometry.top + 'px',
          height: geometry.height + 'px',
        }"
      ></span>
      <span
        v-if="geometry.y !== undefined"
        class="chart-inspection-dot"
        aria-hidden="true"
        :style="{ left: geometry.x + 'px', top: geometry.y + 'px' }"
      ></span>
      <span
        ref="tooltip"
        class="chart-inspection-tooltip"
        role="status"
        :style="{ left: tooltipLeft + 'px', bottom: 'calc(100% + 6px)' }"
      >
        <span class="chart-inspection-label">{{ current.label }}</span>
        <strong v-for="(value, index) in current.values" :key="index">{{
          value
        }}</strong>
      </span>
    </template>
  </div>
</template>

<style scoped>
.chart-inspection {
  position: relative;
  min-width: 0;
  touch-action: pan-y;
  cursor: crosshair;
}
.chart-inspection:focus-visible {
  outline: 1px solid var(--muted);
  outline-offset: 3px;
  border-radius: 3px;
}
.chart-inspection-guide {
  position: absolute;
  width: 0;
  border-left: 1px dashed var(--muted);
  opacity: 0.8;
  pointer-events: none;
  z-index: 1;
}
.chart-inspection-dot {
  position: absolute;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background: var(--text);
  border: 1px solid var(--panel);
  pointer-events: none;
  z-index: 2;
}
.chart-inspection-tooltip {
  position: absolute;
  z-index: 5;
  transform: translateX(-50%);
  display: grid;
  gap: 3px;
  padding: 7px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 3px 12px #0003;
  font:
    12px/1.35 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
  width: max-content;
  max-width: min(230px, calc(100vw - 32px));
  pointer-events: none;
}
.chart-inspection-label {
  color: var(--muted);
  font-size: 11px;
}
.chart-inspection-tooltip strong {
  font-weight: 600;
}
</style>
