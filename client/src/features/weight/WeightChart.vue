<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { appearanceRevision } from "../../shared/theme";
import {
  DAY_MS,
  measurementX,
  kgText,
  type Measurement,
  type Point,
} from "./model";

const props = defineProps<{
  measurements: Measurement[];
  trend: Point[];
  start: number;
  end: number;
  target: number | null;
  projection?: [Point, Point];
}>();
const canvas = ref<HTMLCanvasElement>();
const frame = ref<HTMLElement>();
const active = ref<number | null>(null);
const targetOutside = ref(false);
const hint = ref({ x: 0, y: 0, label: "", value: "" });
const dots = computed(() =>
  props.measurements
    .map((entry) => ({ ...entry, x: measurementX(entry) }))
    .sort((a, b) => a.x - b.x),
);
const date = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});
const detailDate = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC",
  dateStyle: "medium",
});
const exactNumber = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 12,
});
let observer: ResizeObserver | undefined;
let plotted: { x: number; y: number }[] = [];

function draw() {
  const element = canvas.value;
  if (!element || !frame.value || !dots.value.length) return;
  const ctx = element.getContext("2d");
  if (!ctx) return;
  const width = element.clientWidth,
    height = element.clientHeight;
  const scale = window.devicePixelRatio || 1;
  element.width = Math.round(width * scale);
  element.height = Math.round(height * scale);
  ctx.scale(scale, scale);
  const styles = getComputedStyle(element);
  const color = (name: string) => styles.getPropertyValue(name).trim();
  const text = color("--text"),
    muted = color("--muted"),
    surface = color("--bg");
  const accent = color("--weight-projection-color");
  const endpoint = props.projection?.[1];
  const origin = props.projection?.[0];
  const todayX = props.end - 0.5;
  // The fitted line can start before today. Draw its extrapolation only in the forecast region.
  const forecastStart =
    origin && endpoint
      ? {
          x: todayX,
          kg:
            origin.kg +
            ((endpoint.kg - origin.kg) * (todayX - origin.x)) /
              (endpoint.x - origin.x),
        }
      : undefined;
  ctx.font = "11px system-ui, sans-serif";
  const measurements = [...dots.value, ...props.trend].map((point) => point.kg);
  if (forecastStart && endpoint)
    measurements.push(forecastStart.kg, endpoint.kg);
  const min = Math.min(...measurements);
  const max = Math.max(...measurements);
  const neighbors = Math.max(1.2, (max - min) * 1.2);
  const target = props.target;
  const showTarget =
    target != null && target >= min - neighbors && target <= max + neighbors;
  targetOutside.value = target != null && !showTarget;
  const lower = showTarget ? Math.min(min, target) : min;
  const upper = showTarget ? Math.max(max, target) : max;
  const center = (lower + upper) / 2;
  const spread = Math.max(1.6, (upper - lower) * 1.22);
  const intervals = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const tick = intervals.find((step) => step >= spread / 4) ?? 1000;
  const low = Math.floor((center - spread / 2) / tick) * tick;
  const high = Math.ceil((center + spread / 2) / tick) * tick;
  const axisNumber = (value: number) =>
    value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const left = Math.max(
    44,
    Math.max(
      ctx.measureText(axisNumber(high)).width,
      ctx.measureText(axisNumber(low)).width,
    ) + 16,
  );
  const right = width - 15,
    top = endpoint ? 35 : 20,
    bottom = height - 32;
  const lastX = endpoint ? endpoint.x + 0.5 : props.end;
  const x = (value: number) =>
    left + ((value - props.start) / (lastX - props.start)) * (right - left);
  const y = (value: number) =>
    bottom - ((value - low) / (high - low)) * (bottom - top);

  function rule(x1: number, y1: number, x2: number, y2: number) {
    ctx!.beginPath();
    ctx!.moveTo(x1, y1);
    ctx!.lineTo(x2, y2);
    ctx!.stroke();
  }

  if (endpoint) {
    const shade = ctx.createLinearGradient(x(todayX), 0, right, 0);
    shade.addColorStop(0, "transparent");
    shade.addColorStop(1, accent + "23");
    ctx.fillStyle = shade;
    ctx.fillRect(x(todayX), top, right - x(todayX), bottom - top);
  }

  ctx.fillStyle = muted;
  ctx.strokeStyle = color("--line");
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let value = low; value <= high; value += tick) {
    const lineY = y(value);
    rule(left, lineY, right, lineY);
    ctx.fillText(axisNumber(value), left - 8, lineY);
  }

  const spans = width < 500 ? 3 : 5;
  for (let i = 0; i < spans; i++) {
    const day = Math.round(
      props.start + ((lastX - props.start - 1) * i) / (spans - 1),
    );
    ctx.textAlign = i === 0 ? "left" : i === spans - 1 ? "right" : "center";
    ctx.fillText(
      date.format(day * DAY_MS),
      i === spans - 1 ? right : x(day),
      bottom + 16,
    );
  }

  if (showTarget) {
    ctx.strokeStyle = muted;
    ctx.setLineDash([2, 5]);
    rule(left, y(target!), right, y(target!));
    ctx.setLineDash([]);
  }

  if (endpoint) {
    ctx.strokeStyle = accent + "70";
    rule(x(todayX), top, x(todayX), bottom);
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillStyle = accent;
    const todayWidth = ctx.measureText("Today").width;
    ctx.fillText("Today", Math.min(x(todayX), right - todayWidth), top - 12);
  }

  function line(
    points: Point[],
    stroke: string,
    strokeWidth: number,
    maximumGap = 7,
  ) {
    ctx!.lineWidth = strokeWidth;
    ctx!.strokeStyle = stroke;
    ctx!.lineJoin = "round";
    ctx!.lineCap = "round";
    ctx!.beginPath();
    points.forEach((point, index) => {
      if (index === 0 || point.x - points[index - 1].x > maximumGap)
        ctx!.moveTo(x(point.x), y(point.kg));
      else ctx!.lineTo(x(point.x), y(point.kg));
    });
    ctx!.stroke();
  }

  function dot(px: number, py: number, radius: number, fill: string) {
    ctx!.fillStyle = fill;
    ctx!.beginPath();
    ctx!.arc(px, py, radius, 0, Math.PI * 2);
    ctx!.fill();
  }

  line(dots.value, color("--control"), 1);
  line(props.trend, text, 2.3);
  if (forecastStart && endpoint) {
    ctx.setLineDash([6, 5]);
    line([forecastStart, endpoint], accent, 2.4, Infinity);
    ctx.setLineDash([]);
    const px = x(endpoint.x),
      py = y(endpoint.kg);
    dot(px, py, 7, accent + "30");
    dot(px, py, 3.5, accent);
    ctx.font = "600 12px system-ui, sans-serif";
    const label = kgText(Math.round(endpoint.kg * 10) / 10) + " kg";
    const labelWidth = ctx.measureText(label).width + 16;
    const labelX = Math.max(
      left,
      Math.min(right - labelWidth, px - labelWidth + 4),
    );
    const labelY = py - 31 < top ? py + 10 : py - 31;
    ctx.beginPath();
    ctx.roundRect(labelX, labelY, labelWidth, 22, 6);
    ctx.fillStyle = surface;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = accent + "65";
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = accent;
    ctx.fillText(label, labelX + labelWidth / 2, labelY + 11);
  }

  plotted = dots.value.map((point) => ({ x: x(point.x), y: y(point.kg) }));
  if (active.value !== null && plotted[active.value]) {
    const point = plotted[active.value];
    ctx.strokeStyle = color("--control");
    ctx.lineWidth = 1;
    rule(point.x, top, point.x, bottom);
  }
  plotted.forEach((point, index) => {
    const selected = index === active.value;
    if (selected) dot(point.x, point.y, 7, surface);
    dot(point.x, point.y, selected ? 4 : 2.8, selected ? text : muted);
  });

  if (active.value !== null && plotted[active.value]) {
    const point = plotted[active.value];
    const entry = dots.value[active.value];
    hint.value = {
      x: Math.min(width - 76, Math.max(76, point.x)),
      y: Math.max(4, point.y - 58),
      label:
        detailDate.format(entry.x * DAY_MS) +
        (entry.time ? " · " + entry.time : ""),
      value: exactNumber.format(entry.kg) + " kg",
    };
  }
}

function select(index: number | null) {
  active.value = index;
  draw();
}
function pointer(event: PointerEvent) {
  if (!canvas.value) return;
  const bounds = canvas.value.getBoundingClientRect();
  let best = 32,
    nearest: number | null = null;
  plotted.forEach((point, index) => {
    const distance = Math.hypot(
      event.clientX - bounds.left - point.x,
      event.clientY - bounds.top - point.y,
    );
    if (distance < best) {
      best = distance;
      nearest = index;
    }
  });
  if (nearest !== active.value) select(nearest);
}
function pointerLeave(event: PointerEvent) {
  if (event.pointerType !== "touch") select(null);
}
function keyboard(event: KeyboardEvent) {
  if (event.key === "Escape") {
    select(null);
    return;
  }
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const last = dots.value.length - 1;
  if (event.key === "Home") select(0);
  else if (event.key === "End") select(last);
  else if (active.value === null) select(event.key === "ArrowLeft" ? last : 0);
  else
    select(
      Math.max(
        0,
        Math.min(last, active.value + (event.key === "ArrowLeft" ? -1 : 1)),
      ),
    );
}
onMounted(() => {
  observer = new ResizeObserver(draw);
  if (frame.value) observer.observe(frame.value);
  draw();
});
onUnmounted(() => observer?.disconnect());
watch(appearanceRevision, draw, { flush: "post" });
watch(
  () => [
    props.measurements,
    props.trend,
    props.start,
    props.end,
    props.target,
    props.projection,
  ],
  () => {
    active.value = null;
    draw();
  },
  { flush: "post" },
);
</script>

<template>
  <div class="weight-chart">
    <div ref="frame" class="weight-chart-frame">
      <canvas
        ref="canvas"
        tabindex="0"
        role="img"
        aria-label="Weight in kilograms over time. Use the arrow keys to inspect measurements."
        @pointermove="pointer"
        @pointerdown="pointer"
        @pointerleave="pointerLeave"
        @keydown="keyboard"
        @blur="select(null)"
      ></canvas>
      <div
        v-if="active !== null && hint.value"
        class="weight-tooltip"
        role="status"
        :style="{ left: hint.x + 'px', top: hint.y + 'px' }"
      >
        <small>{{ hint.label }}</small><strong>{{ hint.value }}</strong>
      </div>
    </div>
    <div class="weight-chart-key">
      <span><i class="key-measurement"></i>Measurements</span>
      <span
        v-if="trend.length"
        title="Rolling average across recorded days in the last seven days"
        ><i class="key-trend"></i>7-day trend</span
      >
      <span v-if="projection"><i class="key-projection"></i>Projection</span>
      <span v-if="target != null"
        ><i class="key-target"></i
        >{{ targetOutside ? "Target outside chart" : "Target" }} ·
        {{ kgText(target) }} kg</span
      >
    </div>
  </div>
</template>
