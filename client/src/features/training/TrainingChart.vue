<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { appearanceRevision } from "../../shared/theme";
import { dateLabel, number, type Point } from "./model";

const props = defineProps<{
  points: Point[];
  unit: string;
  label: string;
  minSpan?: number;
  digits?: number;
}>();
const chartNumber = (value: number) =>
  props.digits === undefined
    ? number(value)
    : value.toLocaleString(undefined, { maximumFractionDigits: props.digits });
const canvas = ref<HTMLCanvasElement>();
const selected = ref<number | null>(null);
const active = computed(
  () => props.points[selected.value ?? props.points.length - 1],
);
const tickDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
let observer: ResizeObserver | undefined;
let xCoordinates: number[] = [];

function draw() {
  const element = canvas.value;
  if (!element || !props.points.length) return;
  const ctx = element.getContext("2d");
  if (!ctx) return;
  const width = element.clientWidth,
    height = element.clientHeight,
    scale = window.devicePixelRatio || 1;
  if (!width || !height) return;
  element.width = Math.round(width * scale);
  element.height = Math.round(height * scale);
  ctx.scale(scale, scale);
  const style = getComputedStyle(element);
  const color = (key: string) => style.getPropertyValue(key).trim();
  const points = props.points;
  let min = Infinity,
    max = -Infinity;
  for (const { value } of points) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const rough = Math.max(props.minSpan ?? 1, (max - min) * 1.18) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    (["reps", "sets"].includes(props.unit)
      ? Math.max(1, magnitude)
      : magnitude) *
    ([1, 2, 5, 10].find((candidate) => candidate * magnitude >= rough) ?? 10);
  const low = Math.max(0, Math.floor((min - step * 0.45) / step) * step);
  const high = Math.max(
    low + step * 2,
    Math.ceil((max + step * 0.45) / step) * step,
  );
  ctx.font = "11px system-ui, sans-serif";
  const left = Math.max(
    42,
    ctx.measureText(`${chartNumber(high)} ${props.unit}`).width + 12,
  );
  const right = width - 14,
    top = 19,
    bottom = height - 30;
  const first = Date.parse(points[0].date),
    last = Date.parse(points[points.length - 1].date);
  const x = (stamp: number) =>
    first === last
      ? (left + right) / 2
      : left + ((stamp - first) / (last - first)) * (right - left);
  const y = (value: number) =>
    bottom - ((value - low) / (high - low)) * (bottom - top);
  xCoordinates = points.map((point) => x(Date.parse(point.date)));
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = color("--line");
  ctx.fillStyle = color("--muted");
  for (let i = 0; i <= Math.round((high - low) / step); i++) {
    const value = low + i * step;
    ctx.beginPath();
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.stroke();
    ctx.fillText(`${chartNumber(value)} ${props.unit}`, left - 7, y(value));
  }
  const ticks = first === last ? 1 : width < 460 ? 3 : 5;
  for (let i = 0; i < ticks; i++) {
    const stamp =
      ticks === 1 ? first : first + ((last - first) * i) / (ticks - 1);
    ctx.textAlign =
      ticks === 1
        ? "center"
        : i === 0
          ? "left"
          : i === ticks - 1
            ? "right"
            : "center";
    ctx.fillText(tickDate.format(stamp), x(stamp), bottom + 16);
  }
  const accent = color("--accent");
  if (selected.value !== null && xCoordinates[selected.value] !== undefined) {
    ctx.strokeStyle = color("--muted");
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(xCoordinates[selected.value], top);
    ctx.lineTo(xCoordinates[selected.value], bottom);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach((point, i) => {
    if (i === 0) ctx.moveTo(xCoordinates[i], y(point.value));
    else ctx.lineTo(xCoordinates[i], y(point.value));
  });
  ctx.stroke();
  for (const [i, point] of points.entries()) {
    ctx.beginPath();
    ctx.fillStyle =
      point === active.value ? color("--accent-secondary") : accent;
    ctx.arc(
      xCoordinates[i],
      y(point.value),
      point === active.value ? 4.5 : 3,
      0,
      2 * Math.PI,
    );
    ctx.fill();
  }
}

function pick(event: PointerEvent) {
  if (!xCoordinates.length) return;
  const x = event.clientX - canvas.value!.getBoundingClientRect().left;
  selected.value = xCoordinates.reduce(
    (closest, value, i) =>
      Math.abs(value - x) < Math.abs(xCoordinates[closest] - x) ? i : closest,
    0,
  );
}
function stepPoint(direction: number) {
  selected.value = Math.max(
    0,
    Math.min(
      props.points.length - 1,
      (selected.value ?? props.points.length - 1) + direction,
    ),
  );
}
watch(
  () => props.points,
  () => {
    selected.value = null;
    draw();
  },
  { flush: "post" },
);
watch(selected, draw);
watch(appearanceRevision, draw, { flush: "post" });
onMounted(() => {
  observer = new ResizeObserver(draw);
  if (canvas.value) observer.observe(canvas.value);
  draw();
});
onUnmounted(() => observer?.disconnect());
</script>

<template>
  <figure class="training-chart">
    <canvas
      ref="canvas"
      tabindex="0"
      :aria-label="label + ' over time. Use arrow keys to inspect data points.'"
      @pointerdown="pick"
      @pointermove="pick"
      @pointerleave="
        (event) => {
          if (event.pointerType !== 'touch') selected = null;
        }
      "
      @pointercancel="selected = null"
      @blur="selected = null"
      @keydown.esc="selected = null"
      @keydown.home.prevent="selected = 0"
      @keydown.end.prevent="selected = points.length - 1"
      @keydown.left.prevent="stepPoint(-1)"
      @keydown.right.prevent="stepPoint(1)"
    ></canvas>
    <figcaption v-if="active">
      <strong>{{ chartNumber(active.value) }} {{ unit }}</strong
      ><span
        >{{ dateLabel(active.date)
        }}<template v-if="active.detail"> · {{ active.detail }}</template></span
      >
    </figcaption>
  </figure>
</template>
