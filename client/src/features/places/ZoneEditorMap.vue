<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import * as L from "leaflet";
import PlacesMapFrame from "./PlacesMapFrame.vue";
import { lightMode, appearanceRevision } from "../../shared/theme";
import {
  austria,
  latLng,
  toPoint,
  privateMap,
  privateStreetLayer,
} from "./leaflet-map";
import type { Coordinate, Zone } from "./model";

const props = defineProps<{
  point: Coordinate | null;
  focus: Coordinate | null;
  nearby: Coordinate | null;
  zones: Zone[];
  radius: number;
  color: string;
  picking: boolean;
  streetMap: boolean;
}>();
const emit = defineEmits<{
  place: [point: Coordinate];
  move: [point: Coordinate];
}>();
const node = ref<HTMLElement>();
const tileError = ref(false);
let map: L.Map | undefined;
let marker: L.Marker | undefined;
let boundary: L.Circle | undefined;
let resize: ResizeObserver | undefined;
let context: L.LayerGroup | undefined;
let streets: ReturnType<typeof privateStreetLayer> | undefined;
const pin = L.divIcon({
  className: "zone-marker",
  iconSize: [26, 26],
  iconAnchor: [13, 13],
});

function drawStreets() {
  streets?.remove();
  streets = undefined;
  tileError.value = false;
  if (map && props.streetMap)
    streets = privateStreetLayer(map, () => {
      tileError.value = true;
    });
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
  if (!boundary)
    boundary = L.circle(position, {
      radius: props.radius,
      color: props.color,
      weight: 2,
      fillOpacity: 0.16,
      interactive: false,
    }).addTo(map);
  else
    boundary
      .setLatLng(position)
      .setRadius(props.radius)
      .setStyle({ color: props.color });
  if (!marker) {
    marker = L.marker(position, {
      icon: pin,
      draggable: true,
      title: "Zone center",
    }).addTo(map);
    marker.on("drag", () => {
      if (marker) boundary?.setLatLng(marker.getLatLng());
    });
    marker.on("dragend", () => {
      if (marker) emit("move", toPoint(marker.getLatLng()));
    });
  } else marker.setLatLng(position);
}
function drawContext() {
  if (!map) return;
  context ??= L.layerGroup().addTo(map);
  context.clearLayers();
  for (const zone of props.zones)
    L.circle(latLng(zone), {
      radius: zone.radius,
      color: zone.color,
      weight: 1,
      fillOpacity: 0.09,
      interactive: false,
    }).addTo(context);
  if (props.nearby)
    L.circleMarker(latLng(props.nearby), {
      radius: 4,
      color: getComputedStyle(document.documentElement)
        .getPropertyValue("--accent-secondary")
        .trim(),
      fillOpacity: 0.75,
      interactive: false,
    }).addTo(context);
}
function centerPick() {
  if (map) emit("place", toPoint(map.getCenter()));
}
onMounted(() => {
  if (!node.value) return;
  const initial = props.focus ?? props.point ?? props.nearby;
  map = privateMap(node.value, initial ?? austria, initial ? 16 : 7);
  map.on("click", (event: L.LeafletMouseEvent) => {
    if (props.picking) emit("place", toPoint(event.latlng));
  });
  resize = new ResizeObserver(() => map?.invalidateSize({ pan: false }));
  resize.observe(node.value);
  drawContext();
  drawStreets();
  drawPoint();
});
watch(() => [props.point, props.radius, props.color], drawPoint);
watch(
  () => props.focus,
  (point) => {
    if (point) map?.setView(latLng(point), 16);
  },
);
watch(() => [props.nearby, props.zones], drawContext);
watch(appearanceRevision, drawContext, { flush: "post" });
watch(() => props.streetMap, drawStreets);
onUnmounted(() => {
  resize?.disconnect();
  streets?.remove();
  map?.remove();
});
</script>

<template>
  <div class="zone-map-wrap">
    <PlacesMapFrame>
      <div
        ref="node"
        class="zone-map private-map-surface"
        :class="{ 'zone-map-picking': picking }"
        :style="{
          '--zone-color': color,
          '--places-map-filter': lightMode
            ? 'none'
            : 'invert(.9) hue-rotate(180deg) saturate(.7)',
        }"
        aria-label="Zone location map"
        role="region"
      ></div>
      <div v-if="picking" class="zone-map-actions">
        <button type="button" @click="centerPick">Use map center</button>
      </div>
    </PlacesMapFrame>
    <div v-if="tileError" class="places-entry">
      <small role="status">Some streets are unavailable.</small
      ><button type="button" @click="drawStreets">Retry streets</button>
    </div>
  </div>
</template>

<style scoped>
.zone-map-wrap {
  width: 100%;
}
.zone-map {
  min-width: 0;
}
.zone-map-picking {
  cursor: crosshair;
}
.zone-map-actions {
  margin-top: 6px;
}
.zone-map :deep(.zone-marker) {
  padding: 0;
  border-radius: 50%;
  border: 3px solid white;
  background: var(--zone-color, #527bac);
  cursor: grab;
}
</style>
