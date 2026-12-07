<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { Bounds, Coordinate, Geometry, Point, Zone } from "./model";

const props = defineProps<{ geometry: Geometry; zones: Zone[]; editing?: (Coordinate & { radius: number }) | null; activePoint?: number | null }>();
const emit = defineEmits<{ select: [point: Point]; move: [point: Coordinate]; viewport: [bounds: Bounds]; reset: [] }>();
const canvas = ref<SVGSVGElement>();
const width = ref(640), height = ref(260);
const center = ref<Coordinate>({ lat: 0, lon: 0 });
const scale = ref(1);
let resize: ResizeObserver | undefined;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const wrap = (lon: number) => (lon + 540) % 360 - 180;
const lonFactor = computed(() => Math.max(.03, Math.cos(center.value.lat * Math.PI / 180)));
const pin = (point: Coordinate) => ({
  x: width.value / 2 + wrap(point.lon - center.value.lon) * lonFactor.value * scale.value,
  y: height.value / 2 - (point.lat - center.value.lat) * scale.value,
});
function fit() {
  const zones = props.editing ? [props.editing] : props.zones;
  const points = [...(props.editing ? [] : props.geometry.points), ...zones.flatMap(zone => {
    const radiusLat = zone.radius / 111_195;
    const radiusLon = radiusLat / Math.max(.03, Math.cos(zone.lat * Math.PI / 180));
    return [{ lat: clamp(zone.lat - radiusLat, -90, 90), lon: wrap(zone.lon - radiusLon) },
      { lat: clamp(zone.lat + radiusLat, -90, 90), lon: wrap(zone.lon + radiusLon) }];
  })];
  if (!points.length) return;
  const initial = points[0].lon;
  const ys = points.map(item => item.lat), xs = points.map(item => wrap(item.lon - initial));
  const low = Math.min(...ys), high = Math.max(...ys), left = Math.min(...xs), right = Math.max(...xs);
  center.value = { lat: (low + high) / 2, lon: wrap(initial + (left + right) / 2) };
  const border = props.editing ? Math.max(.001, props.editing.radius / 111_195 * 2.8) : .0015;
  scale.value = Math.min(width.value / (Math.max(right - left, border) * lonFactor.value + border / 2),
    height.value / (Math.max(high - low, border) + border / 2)) * .8;
}
watch(() => props.geometry, (next, previous) => { if (!previous?.points.length && next.points.length) fit(); });
watch(() => props.zones.length, () => { if (!props.geometry.points.length) fit(); });
onMounted(() => {
  let initial = true;
  resize = new ResizeObserver(([entry]) => {
    width.value = entry.contentRect.width || 640;
    height.value = entry.contentRect.height || 260;
    if (initial) { fit(); initial = false; }
  });
  if (canvas.value) resize.observe(canvas.value);
  fit();
});
onUnmounted(() => resize?.disconnect());
function changed() {
  const horizontal = width.value / 2 / scale.value / lonFactor.value, vertical = height.value / 2 / scale.value;
  emit("viewport", {
    south: clamp(center.value.lat - vertical, -90, 90), north: clamp(center.value.lat + vertical, -90, 90),
    west: horizontal >= 180 ? -180 : wrap(center.value.lon - horizontal),
    east: horizontal >= 180 ? 180 : wrap(center.value.lon + horizontal),
  });
}
function zoom(factor: number) {
  scale.value = clamp(scale.value * factor, 2, 1_000_000);
  changed();
}
function pan(dx: number, dy: number) {
  center.value = { lat: clamp(center.value.lat + dy / scale.value, -90, 90),
    lon: wrap(center.value.lon - dx / scale.value / lonFactor.value) };
}
let drag: { id: number; x: number; y: number; moved: boolean; center: boolean } | undefined;
function down(event: PointerEvent) {
  if (event.button !== 0 || !canvas.value) return;
  if (event.target instanceof Element && event.target.closest("[data-point]")) return;
  const marker = event.target instanceof Element && !!event.target.closest("[data-center]");
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, center: marker && !!props.editing };
  canvas.value.setPointerCapture(event.pointerId);
}
function move(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId || !canvas.value) return;
  if (!drag.moved && Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 3) return;
  drag.moved = true;
  if (drag.center) {
    const rect = canvas.value.getBoundingClientRect();
    emit("move", {
      lat: clamp(center.value.lat - (event.clientY - rect.top - height.value / 2) / scale.value, -90, 90),
      lon: wrap(center.value.lon + (event.clientX - rect.left - width.value / 2) / scale.value / lonFactor.value),
    });
  } else pan(event.clientX - drag.x, event.clientY - drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
}
function up(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return;
  if (drag.moved && !drag.center) changed();
  drag = undefined;
}
function key(event: KeyboardEvent) {
  if (event.target !== canvas.value) return;
  const movement: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
  const offset = movement[event.key];
  if (!offset) return;
  event.preventDefault();
  pan(...offset);
  changed();
}
const line = (points: Point[]) => points.map(point => { const { x, y } = pin(point); return `${x},${y}`; }).join(" ");
const meters = computed(() => 111_195 / scale.value);
const step = computed(() => { const target = 72 * meters.value; const base = 10 ** Math.floor(Math.log10(target)); return base * (target / base >= 5 ? 5 : target / base >= 2 ? 2 : 1); });
const visible = (point: Coordinate) => {
  const { x, y } = pin(point);
  return x > -50 && x < width.value + 50 && y > -50 && y < height.value + 50;
};
</script>

<template>
  <div class="places-map">
    <svg ref="canvas" :viewBox="`0 0 ${width} ${height}`" tabindex="0" role="group" aria-label="Private location map. Use the arrow keys to pan."
      @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="key">
      <g v-for="segment in geometry.segments" :key="`${segment[0].id}-${segment[1].id}`" aria-hidden="true">
        <polyline :points="line(segment)" class="places-map-track" />
      </g>
      <g v-for="zone in zones.filter(visible)" :key="zone.id" aria-hidden="true">
        <circle :cx="pin(zone).x" :cy="pin(zone).y" :r="Math.max(4, zone.radius / meters)" :stroke="zone.color" :fill="zone.color" fill-opacity=".09" />
        <text :x="pin(zone).x + 9" :y="Math.max(17, pin(zone).y - 10)">{{ zone.name }}</text>
      </g>
      <g v-for="point in geometry.points.filter(visible)" :key="point.id" data-point role="button"
        :tabindex="point.id === activePoint || point.id === geometry.points.at(-1)?.id ? 0 : -1"
        aria-label="Select location measurement" @click="emit('select', point)" @keydown.enter.stop="emit('select', point)" @keydown.space.prevent="emit('select', point)">
        <circle :cx="pin(point).x" :cy="pin(point).y" :r="point.id === activePoint ? 7 : 3.5"
          :class="{ 'places-map-selected': point.id === activePoint || point.id === geometry.points.at(-1)?.id }" />
      </g>
      <g v-if="editing" data-center aria-label="Drag zone center">
        <circle :cx="pin(editing).x" :cy="pin(editing).y" :r="editing.radius / meters" class="places-map-radius" />
        <circle :cx="pin(editing).x" :cy="pin(editing).y" r="13" class="places-map-handle" />
      </g>
    </svg>
    <div v-if="!editing && !geometry.points.length && !zones.length" class="places-map-empty muted">No locations to map</div>
    <div class="places-map-tools">
      <button type="button" aria-label="Zoom in" @click="zoom(1.5)">+</button>
      <button type="button" aria-label="Zoom out" @click="zoom(1 / 1.5)">−</button>
      <button type="button" @click="fit(); emit('reset')">Fit</button>
    </div>
    <span v-if="editing || zones.length || geometry.points.length" class="places-map-scale" :style="{ width: step / meters + 'px' }">{{ step >= 1000 ? step / 1000 + ' km' : step + ' m' }}</span>
  </div>
</template>

<style scoped>
.places-map { position: relative; overflow: hidden; border-radius: 12px; background-color: var(--panel); background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px); background-size: 32px 32px; border: 1px solid var(--line); }
.places-map svg { display: block; width: 100%; height: clamp(210px, 42vw, 350px); touch-action: none; cursor: grab; }
.places-map svg:active { cursor: grabbing; }
.places-map svg:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
.places-map text { fill: var(--text); paint-order: stroke; stroke: var(--panel); stroke-width: 4px; font-size: 13px; pointer-events: none; }
.places-map-track { stroke: #769bc9; stroke-width: 2; stroke-dasharray: 4 4; fill: none; opacity: .75; }
.places-map [data-point] { cursor: pointer; fill: #769bc9; }
.places-map .places-map-selected { stroke: var(--text); stroke-width: 2; }
.places-map-handle { cursor: move; fill: #769bc9; stroke: var(--text); stroke-width: 2; }
.places-map-radius { fill: #769bc930; stroke: #769bc9; stroke-dasharray: 5 4; }
.places-map-tools { position: absolute; right: 8px; top: 8px; display: flex; gap: 4px; }
.places-map-tools button { background: var(--panel); line-height: 1; min-height: 36px; min-width: 36px; padding: 5px 8px; }
.places-map-scale { position: absolute; left: 10px; bottom: 9px; border-bottom: 1px solid currentColor; color: var(--muted); font-size: .73rem; white-space: nowrap; text-align: center; }
.places-map-empty { position: absolute; inset: 45% 0 auto; text-align: center; pointer-events: none; }
</style>
