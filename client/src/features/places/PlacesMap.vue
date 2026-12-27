<script setup lang="ts">
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import * as L from "leaflet";
import { lightMode, appearanceRevision } from "../../shared/theme";
import { renderHtml } from "../../shared/html";
import { icon, icons, type IconName } from "../../shared/icons";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PlacesMapFrame from "./PlacesMapFrame.vue";
import {
  austria,
  latLng,
  privateMap,
  privateStreetLayer,
  viewportBounds,
} from "./leaflet-map";
import type { Bounds, Geometry, Point, Zone } from "./model";

const props = defineProps<{
  geometry: Geometry;
  zones: Zone[];
  activePoint?: number | null;
  streetMap?: boolean;
}>();
const emit = defineEmits<{
  select: [point: Point];
  viewport: [bounds: Bounds];
  reset: [];
}>();
const node = ref<HTMLElement>();
const frame = ref<InstanceType<typeof PlacesMapFrame>>();
const tileError = ref(false);
const hasLocations = computed(
  () => !!(props.geometry.points.length || props.zones.length),
);
let map: L.Map | undefined,
  tracks: L.LayerGroup | undefined,
  places: L.LayerGroup | undefined,
  fixes: L.LayerGroup | undefined;
let streets: ReturnType<typeof privateStreetLayer> | undefined;
let resize: ResizeObserver | undefined,
  timer: ReturnType<typeof setTimeout> | undefined;
let fullGeometry: Geometry = props.geometry;
let fitted = false,
  resetting = false,
  suppress = false;
const markers = new Map<number, L.Marker>();
function tooltip(text: string) {
  const el = document.createElement("span");
  el.textContent = text;
  return el;
}
function drawStreets() {
  streets?.remove();
  streets = undefined;
  tileError.value = false;
  if (
    map &&
    props.streetMap &&
    (hasLocations.value || fullGeometry.points.length)
  )
    streets = privateStreetLayer(map, () => {
      tileError.value = true;
    });
}
function quietly(action: () => void) {
  suppress = true;
  try {
    action();
  } finally {
    suppress = false;
  }
}
function fit() {
  if (!map) return;
  const anchor = fullGeometry.points[0]?.lon ?? props.zones[0]?.lon;
  if (anchor === undefined) return;
  const bounds = L.latLngBounds([]);
  for (const point of fullGeometry.points) bounds.extend(latLng(point, anchor));
  for (const zone of props.zones) {
    const radiusLat = zone.radius / 111195;
    const radiusLon =
      radiusLat / Math.max(0.03, Math.cos((zone.lat * Math.PI) / 180));
    const [lat, lon] = latLng(zone, anchor);
    bounds.extend([Math.max(-85, lat - radiusLat), lon - radiusLon]);
    bounds.extend([Math.min(85, lat + radiusLat), lon + radiusLon]);
  }
  if (bounds.isValid()) {
    quietly(() =>
      map?.fitBounds(bounds, {
        padding: [28, 28],
        maxZoom: 16,
        animate: false,
      }),
    );
    fitted = true;
  }
}
function draw() {
  if (!map || !tracks || !places || !fixes) return;
  const anchor = map.getCenter().lng;
  tracks.clearLayers();
  places.clearLayers();
  fixes.clearLayers();
  markers.clear();
  for (const segment of props.geometry.segments) {
    if (segment.length < 2) continue;
    const first = latLng(segment[0], anchor);
    L.polyline(
      [first, ...segment.slice(1).map((point) => latLng(point, first[1]))],
      {
        color: getComputedStyle(document.documentElement)
          .getPropertyValue("--accent")
          .trim(),
        weight: 3,
        dashArray: "5 6",
        opacity: 0.85,
        interactive: false,
      },
    ).addTo(tracks);
  }
  for (const zone of props.zones) {
    const position = latLng(zone, anchor);
    L.circle(position, {
      radius: zone.radius,
      color: zone.color,
      weight: 1.5,
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(places);
    const name = Object.hasOwn(icons, zone.icon)
      ? (zone.icon as IconName)
      : "pin";
    const content = document.createElement("span");
    content.className = "places-zone-glyph";
    renderHtml(content, icon(name, 16));
    const marker = L.marker(position, {
      icon: L.divIcon({
        className: "places-zone-pin",
        html: content,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      }),
      title: zone.name,
      keyboard: true,
      zIndexOffset: 100,
    }).addTo(places);
    const el = marker.getElement();
    if (el) {
      el.style.backgroundColor = zone.color;
      el.setAttribute("aria-label", zone.name);
    }
    marker.bindTooltip(tooltip(zone.name), {
      direction: "top",
      offset: [0, -13],
    });
    marker.on("click", () => marker.openTooltip());
    marker.on("keypress", (event: L.LeafletKeyboardEvent) => {
      if (event.originalEvent.key === "Enter") marker.openTooltip();
    });
  }
  const latest = props.geometry.points.reduce<Point | undefined>(
    (prior, point) => (!prior || point.stamp > prior.stamp ? point : prior),
    undefined,
  );
  for (const point of props.geometry.points) {
    const marker = L.marker(latLng(point, anchor), {
      icon: fixIcon(point.id === props.activePoint || point.id === latest?.id),
      title: "Select location measurement",
      keyboard: point.id === props.activePoint || point.id === latest?.id,
      zIndexOffset:
        point.id === props.activePoint || point.id === latest?.id ? 200 : 0,
    }).addTo(fixes);
    marker.on("click", () => {
      frame.value?.close();
      emit("select", point);
    });
    marker.on("keypress", (event: L.LeafletKeyboardEvent) => {
      if (
        event.originalEvent.key === " " ||
        event.originalEvent.key === "Enter"
      ) {
        event.originalEvent.preventDefault();
        frame.value?.close();
        emit("select", point);
      }
    });
    markers.set(point.id, marker);
  }
}
function fixIcon(active: boolean) {
  return L.divIcon({
    className: "places-fix" + (active ? " places-fix-active" : ""),
    iconSize: active ? [14, 14] : [8, 8],
    iconAnchor: active ? [7, 7] : [4, 4],
  });
}
function changed() {
  if (suppress || !map) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!map) return;
    emit("viewport", viewportBounds(map));
    draw();
  }, 180);
}
function reset() {
  clearTimeout(timer);
  resetting = true;
  fit();
  draw();
  emit("reset");
}
function mount() {
  if (map || !node.value) return;
  fullGeometry = props.geometry;
  fitted = false;
  resetting = false;
  map = privateMap(node.value, austria, 7);
  tracks = L.layerGroup().addTo(map);
  places = L.layerGroup().addTo(map);
  fixes = L.layerGroup().addTo(map);
  fit();
  draw();
  drawStreets();
  map.on("moveend zoomend", changed);
  resize = new ResizeObserver(() => {
    if (!map) return;
    quietly(() => map?.invalidateSize({ pan: false, animate: false }));
  });
  resize.observe(node.value);
}
function unmount() {
  clearTimeout(timer);
  resize?.disconnect();
  streets?.remove();
  streets = undefined;
  map?.off("moveend zoomend", changed);
  map?.remove();
  map = undefined;
  tracks = places = fixes = undefined;
  markers.clear();
}
watch(
  () => props.geometry,
  (next) => {
    if (!map) return;
    const initial =
      !fitted || (!fullGeometry.points.length && next.points.length > 0);
    if (initial || resetting) {
      fullGeometry = next;
      resetting = false;
      fit();
    }
    draw();
    if (!streets && props.streetMap && hasLocations.value) drawStreets();
  },
);
watch(
  () => props.zones,
  () => {
    if (!map) return;
    if (!fullGeometry.points.length) fit();
    draw();
    if (!streets && props.streetMap && hasLocations.value) drawStreets();
  },
);
watch(() => props.activePoint, draw);
watch(appearanceRevision, draw, { flush: "post" });
watch(() => props.streetMap, drawStreets);
onMounted(mount);
onActivated(mount);
onDeactivated(unmount);
onUnmounted(unmount);
</script>

<template>
  <div class="places-leaflet-wrap">
    <PlacesMapFrame ref="frame">
      <div
        ref="node"
        class="private-map-surface"
        :style="{
          '--places-map-filter': lightMode
            ? 'none'
            : 'invert(.9) hue-rotate(180deg) saturate(.7)',
        }"
        role="group"
        aria-label="Private location map. Use the arrow keys to pan."
      ></div>
      <button
        v-if="hasLocations"
        type="button"
        class="places-fit-button"
        aria-label="Fit map to all locations"
        @click="reset"
      >
        <AppIcon name="goals" :size="18" /> Fit
      </button>
      <div v-if="!hasLocations" class="places-map-empty muted">
        No locations in this view
      </div>
    </PlacesMapFrame>
    <small v-if="streetMap && hasLocations"
      >Street tiles via OpenStreetMap ·
      <a href="/places#settings">Privacy settings</a></small
    >
    <div v-if="tileError" class="places-entry">
      <small role="status">Some streets are unavailable.</small
      ><button type="button" @click="drawStreets">Retry streets</button>
    </div>
  </div>
</template>

<style scoped>
.places-leaflet-wrap {
  display: grid;
  gap: 6px;
  min-width: 0;
  width: 100%;
}
.places-fit-button {
  position: absolute;
  z-index: 1;
  top: 10px;
  right: 56px;
  display: inline-flex;
  gap: 5px;
  align-items: center;
  min-height: 38px;
  padding: 5px 9px;
  background: var(--panel);
  color: var(--text);
}
.places-map-empty {
  position: absolute;
  inset: 45% 45px auto;
  text-align: center;
  pointer-events: none;
}
</style>
