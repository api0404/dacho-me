<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import * as L from "leaflet";
import { lightMode } from "../../shared/theme";
import "leaflet/dist/leaflet.css";
import { streetTile } from "./street-tiles";
import type { Coordinate, Zone } from "./model";

const props = defineProps<{
  point: Coordinate | null; focus: Coordinate | null; nearby: Coordinate | null;
  zones: Zone[]; radius: number; color: string; picking: boolean; streetMap: boolean;
}>();
const emit = defineEmits<{ place: [point: Coordinate]; move: [point: Coordinate] }>();
const node = ref<HTMLElement>();
const tileError = ref(false);
const austria = { lat: 47.6, lon: 14.1 };
let map: L.Map | undefined;
let marker: L.Marker | undefined;
let boundary: L.Circle | undefined;
let resize: ResizeObserver | undefined;
let context: L.LayerGroup | undefined;
let streets: L.GridLayer | undefined;
const tiles = new Map<HTMLElement, { controller: AbortController; url?: string }>();
const latLng = ({ lat, lon }: Coordinate): L.LatLngTuple => [lat, lon];
const toPoint = ({ lat, lng }: L.LatLng): Coordinate => ({ lat, lon: ((lng + 180) % 360 + 360) % 360 - 180 });
const pin = L.divIcon({ className: "zone-marker", iconSize: [26, 26], iconAnchor: [13, 13] });

function discard(tile: HTMLElement) {
  const state = tiles.get(tile);
  if (!state) return;
  state.controller.abort();
  if (state.url) URL.revokeObjectURL(state.url);
  tiles.delete(tile);
}
class StreetLayer extends L.GridLayer {
  protected override createTile(coords: L.Coords, done: L.DoneCallback) {
    const image = document.createElement("img");
    image.alt = "";
    const controller = new AbortController();
    const tile: { controller: AbortController; url?: string } = { controller };
    tiles.set(image, tile);
    const finish = (error?: Error) => {
      if (controller.signal.aborted) return;
      if (error) tileError.value = true;
      done(error, image);
    };
    image.onload = () => finish();
    image.onerror = () => finish(new Error("Tile unavailable"));
    void streetTile(coords, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      tile.url = URL.createObjectURL(blob);
      image.src = tile.url;
    }, () => finish(new Error("Tile unavailable")));
    return image;
  }
}
function drawStreets() {
  streets?.remove();
  for (const tile of tiles.keys()) discard(tile);
  streets = undefined;
  tileError.value = false;
  if (!map || !props.streetMap) return;
  streets = new StreetLayer({
    maxNativeZoom: 19, keepBuffer: 0, updateWhenIdle: true, updateWhenZooming: false,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
    className: "zone-street-layer",
  }).on("tileunload", (event: L.TileEvent) => discard(event.tile)).addTo(map);
}
function drawPoint() {
  if (!map) return;
  if (!props.point) {
    marker?.remove();
    boundary?.remove();
    marker = undefined;
    boundary = undefined;
    return;
  }
  const position = latLng(props.point);
  if (!boundary) boundary = L.circle(position, {
    radius: props.radius, color: props.color, weight: 2, fillOpacity: .16, interactive: false,
  }).addTo(map);
  else boundary.setLatLng(position).setRadius(props.radius).setStyle({ color: props.color });
  if (!marker) {
    marker = L.marker(position, { icon: pin, draggable: true, title: "Zone center" }).addTo(map);
    marker.on("drag", () => { if (marker) boundary?.setLatLng(marker.getLatLng()); });
    marker.on("dragend", () => { if (marker) emit("move", toPoint(marker.getLatLng())); });
  } else marker.setLatLng(position);
}
function drawContext() {
  if (!map) return;
  context ??= L.layerGroup().addTo(map);
  context.clearLayers();
  for (const zone of props.zones)
    L.circle(latLng(zone), { radius: zone.radius, color: zone.color, weight: 1, fillOpacity: .09, interactive: false }).addTo(context);
  if (props.nearby) L.circleMarker(latLng(props.nearby), {
    radius: 4, color: "#a9bace", fillOpacity: .75, interactive: false,
  }).addTo(context);
}
function centerPick() {
  if (map) emit("place", toPoint(map.getCenter()));
}
onMounted(() => {
  if (!node.value) return;
  const initial = props.focus ?? props.point ?? props.nearby;
  map = L.map(node.value, { maxZoom: 19, minZoom: 3, scrollWheelZoom: false, zoomAnimation: false }).setView(
    latLng(initial ?? austria), initial ? 16 : 7,
  );
  map.attributionControl.setPrefix(false);
  map.on("click", (event: L.LeafletMouseEvent) => { if (props.picking) emit("place", toPoint(event.latlng)); });
  resize = new ResizeObserver(() => map?.invalidateSize({ pan: false }));
  resize.observe(node.value);
  drawContext();
  drawStreets();
  drawPoint();
});
watch(() => [props.point, props.radius, props.color], drawPoint);
watch(() => props.focus, point => { if (point) map?.setView(latLng(point), 16); });
watch(() => [props.nearby, props.zones], drawContext);
watch(() => props.streetMap, drawStreets);
onUnmounted(() => {
  resize?.disconnect();
  map?.remove();
  for (const tile of tiles.keys()) discard(tile);
});
</script>

<template>
  <div class="zone-map-wrap">
    <div ref="node" class="zone-map" :class="{ 'zone-map-picking': picking }" :style="{ '--zone-color': color, '--zone-street-filter': lightMode ? 'none' : 'invert(.9) hue-rotate(180deg) saturate(.7)' }" aria-label="Zone location map" role="region"></div>
    <div v-if="picking" class="zone-map-actions">
      <button type="button" @click="centerPick">Use map center</button>
    </div>
    <small v-if="tileError" role="status">Some streets are unavailable.</small>
  </div>
</template>

<style scoped>
.zone-map-wrap { width: 100%; }
.zone-map { height: clamp(210px, 40vw, 350px); background-color: var(--panel); background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px); background-size: 32px 32px; border: 1px solid var(--line); border-radius: 12px; z-index: 0; }
.zone-map-picking { cursor: crosshair; }
.zone-map-actions { margin-top: 6px; }
.zone-map :deep(.zone-marker) { padding: 0; border-radius: 50%; border: 3px solid white; background: var(--zone-color, #527bac); cursor: grab; }
.zone-map :deep(.zone-street-layer) { filter: var(--zone-street-filter, none); }
.zone-map :deep(.leaflet-bar a), .zone-map :deep(.leaflet-control-attribution) { background: var(--panel); color: var(--text); }
</style>
