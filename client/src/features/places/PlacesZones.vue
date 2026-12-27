<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import PlacesDisclosure from "./PlacesDisclosure.vue";
import PlacesMap from "./PlacesMap.vue";
import ZoneAddressSearch from "./ZoneAddressSearch.vue";
const ZoneEditorMap = defineAsyncComponent(() => import("./ZoneEditorMap.vue"));
import RowMenu from "../../shared/RowMenu.vue";
import { categoryIcon, distinctZoneColor } from "./zone-appearance";
import {
  coordinate,
  emptyGeometry,
  type Config,
  type Coordinate,
  type Zone,
  type ZoneDraft,
} from "./model";

const props = defineProps<{ config: Config; seed?: Coordinate | null }>();
const emit = defineEmits<{ refresh: []; clearSeed: [] }>();
const defaultCoordinate = computed(
  () =>
    props.config.devices
      .filter((device) => device.lastLocation)
      .sort((a, b) => b.lastLocation!.stamp - a.lastLocation!.stamp)[0]
      ?.lastLocation,
);
type Draft = Omit<ZoneDraft, keyof Coordinate> & {
  lat: number | null;
  lon: number | null;
};
const draft = ref<Draft>();
const focus = ref<Coordinate | null>(null);
const picking = ref(false);
const advanced = ref(false);
let suggestedName = "";
let addressPoint: Coordinate | undefined;
const radiusSlider = computed(() =>
  Math.round(
    (100 * Math.log((draft.value?.radius || 100) / 30)) / Math.log(5000 / 30),
  ),
);
const fromSlider = (value: number) =>
  value === 0
    ? 30
    : value === 100
      ? 5000
      : Math.round((30 * (5000 / 30) ** (value / 100)) / 5) * 5;
function updateCoordinates() {
  if (!draft.value) return;
  if (
    !position.value ||
    !addressPoint ||
    position.value.lat !== addressPoint.lat ||
    position.value.lon !== addressPoint.lon
  ) {
    draft.value.address = null;
    addressPoint = undefined;
  }
  focus.value = position.value;
}
const position = computed(() => {
  const { lat, lon } = draft.value ?? {};
  return typeof lat === "number" &&
    typeof lon === "number" &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
    ? { lat, lon }
    : null;
});
const editing = ref<string>();
const editor = ref<HTMLElement>();
const root = ref<HTMLElement>();
const editorHeading = ref<HTMLElement>();
const zonesHeading = ref<HTMLElement>();
let opener: string | undefined;
// The editor replaces the list, so move keyboard focus with it.
watch(
  () => !!draft.value,
  async (open) => {
    if (open)
      opener = document.activeElement?.getAttribute("aria-label") ?? undefined;
    await nextTick();
    if (open) return editorHeading.value?.focus({ preventScroll: true });
    const button = [
      ...(root.value?.querySelectorAll<HTMLElement>("button[aria-label]") ??
        []),
    ].find((item) => item.getAttribute("aria-label") === opener);
    (button ?? zonesHeading.value)?.focus({ preventScroll: true });
  },
);
const error = ref(""),
  notice = ref(""),
  busy = ref(false);
const newCategory = ref("");
type Suggestion = Coordinate & { days: number };
const suggested = ref<Suggestion[]>();
const icons = [
  "pin",
  "home",
  "education",
  "work",
  "training",
  "social",
  "shopping",
  "leisure",
  "travel",
];
const showMap = ref(false);
const desktopQuery = window.matchMedia("(min-width: 1000px)");
const desktop = ref(desktopQuery.matches);
function updateDesktop(event: MediaQueryListEvent) {
  desktop.value = event.matches;
}
onMounted(() => desktopQuery.addEventListener("change", updateDesktop));
onUnmounted(() => desktopQuery.removeEventListener("change", updateDesktop));
const search = ref(""),
  categoryFilter = ref("");
const lifetimeDurations = ref<Record<string, number>>({});
const alphabetical = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});
watch(
  () => props.config,
  async (_, __, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    try {
      const result = await apiJson<{ durations: Record<string, number> }>(
        "/places/zones/durations",
        { cache: "no-store", signal: controller.signal },
      );
      if (!controller.signal.aborted)
        lifetimeDurations.value = result.durations;
    } catch {
      // Zone editing and filtering remain available if historical analytics fail.
      if (!controller.signal.aborted) lifetimeDurations.value = {};
    }
  },
  { immediate: true },
);
const filteredZones = computed(() => {
  const term = search.value.trim().toLocaleLowerCase();
  return props.config.zones
    .filter(
      (zone) =>
        (!categoryFilter.value || zone.category === categoryFilter.value) &&
        (!term ||
          [zone.name, zone.address, zone.category].some((value) =>
            value?.toLocaleLowerCase().includes(term),
          )),
    )
    .sort(
      (a, b) =>
        (lifetimeDurations.value[b.id] ?? 0) -
          (lifetimeDurations.value[a.id] ?? 0) ||
        alphabetical.compare(a.name, b.name) ||
        a.id.localeCompare(b.id),
    );
});
const selectedZone = computed(() =>
  props.config.zones.find((zone) => zone.id === editing.value),
);
const selection = computed(
  () => props.config.zones.filter((zone) => zone.sync && zone.enabled).length,
);
function add(seed?: Coordinate) {
  editing.value = undefined;
  addressPoint = undefined;
  focus.value = seed ?? null;
  picking.value = false;
  advanced.value = false;
  suggestedName = "";
  draft.value = {
    name: "",
    address: null,
    category: "Other",
    lat: seed?.lat ?? null,
    lon: seed?.lon ?? null,
    radius: 100,
    color: distinctZoneColor(props.config.zones.map((zone) => zone.color)),
    icon: categoryIcon("Other"),
    notes: "",
    enabled: true,
    sync: false,
    commute: false,
  };
  notice.value = "";
  error.value = "";
  requestAnimationFrame(() =>
    editor.value?.scrollIntoView({ block: "nearest" }),
  );
}
function edit(zone: Zone) {
  const {
    name,
    address,
    category,
    lat,
    lon,
    radius,
    color,
    icon,
    notes,
    enabled,
    sync,
    commute,
  } = zone;
  editing.value = zone.id;
  addressPoint = address ? { lat, lon } : undefined;
  focus.value = { lat, lon };
  picking.value = false;
  advanced.value = false;
  suggestedName = "";
  draft.value = {
    name,
    address,
    category,
    lat,
    lon,
    radius,
    color,
    icon,
    notes,
    enabled,
    sync,
    commute,
  };
  error.value = "";
  notice.value = "";
  requestAnimationFrame(() =>
    editor.value?.scrollIntoView({ block: "nearest" }),
  );
}
function categoryChanged() {
  const value = draft.value;
  if (!value) return;
  value.icon = categoryIcon(value.category);
  value.color = distinctZoneColor(
    props.config.zones
      .filter((zone) => zone.id !== editing.value)
      .map((zone) => zone.color),
  );
}
function consume() {
  if (props.seed) {
    add(props.seed);
    emit("clearSeed");
  }
}
onMounted(consume);
watch(() => props.seed, consume);
function move(point: Coordinate) {
  if (!draft.value) return;
  const lat = Math.round(point.lat * 1e6) / 1e6,
    lon = Math.round(point.lon * 1e6) / 1e6;
  if (draft.value.lat !== lat || draft.value.lon !== lon) {
    draft.value.address = null;
    addressPoint = undefined;
  }
  draft.value.lat = lat;
  draft.value.lon = lon;
}
function place(point: Coordinate, address: string | null = null) {
  if (!draft.value) return;
  move(point);
  focus.value = point;
  draft.value.address = address;
  addressPoint = address && position.value ? { ...position.value } : undefined;
  picking.value = false;
}
function choose(result: Coordinate & { name: string; address: string }) {
  if (!draft.value) return;
  const name = result.name.slice(0, 60);
  if (!draft.value.name || draft.value.name === suggestedName)
    draft.value.name = name;
  suggestedName = name;
  place(result, result.address);
}
async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await action();
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "The request could not be completed.";
  } finally {
    busy.value = false;
  }
}
async function save() {
  if (!draft.value || !position.value) return;
  const value = { ...draft.value, ...position.value };
  if (
    !addressPoint ||
    value.lat !== addressPoint.lat ||
    value.lon !== addressPoint.lon
  )
    value.address = null;
  await run(async () => {
    await apiJson(
      editing.value ? `/places/zones/${editing.value}` : "/places/zones",
      {
        method: editing.value ? "PUT" : "POST",
        body: JSON.stringify(value),
      },
    );
    notice.value = "Zone saved. History will use the updated boundary.";
    draft.value = undefined;
    emit("refresh");
  });
}
async function remove(zone: Zone) {
  if (
    !confirm(
      `Delete ${zone.name}? History will be reclassified. If it is on your phone, also remove the region in OwnTracks.`,
    )
  )
    return;
  await run(async () => {
    await apiJson(`/places/zones/${zone.id}`, { method: "DELETE" });
    if (editing.value === zone.id) draft.value = undefined;
    notice.value = "Zone deleted.";
    emit("refresh");
  });
}
async function category() {
  await run(async () => {
    await apiJson("/places/categories", {
      method: "POST",
      body: JSON.stringify({ name: newCategory.value }),
    });
    newCategory.value = "";
    notice.value = "Category added.";
    emit("refresh");
  });
}
async function renameCategory(name: string) {
  const next = prompt("Category name", name)?.trim();
  if (!next || next === name) return;
  await run(async () => {
    await apiJson("/places/categories/" + encodeURIComponent(name), {
      method: "PUT",
      body: JSON.stringify({ name: next }),
    });
    if (categoryFilter.value === name) categoryFilter.value = next;
    notice.value = "Category renamed.";
    emit("refresh");
  });
}
async function removeCategory(name: string) {
  const used = props.config.zones.filter(
    (zone) => zone.category === name,
  ).length;
  if (
    !confirm(
      `Delete the category ${name}?` +
        (used
          ? ` ${used} ${used === 1 ? "zone moves" : "zones move"} to Other.`
          : ""),
    )
  )
    return;
  await run(async () => {
    await apiJson("/places/categories/" + encodeURIComponent(name), {
      method: "DELETE",
    });
    if (categoryFilter.value === name) categoryFilter.value = "";
    notice.value = "Category deleted.";
    emit("refresh");
  });
}
</script>

<template>
  <div ref="root" class="dashboard-stack">
    <div
      v-if="!draft"
      class="dashboard-panels places-columns places-zones-layout"
    >
      <section
        class="places-section places-panel dashboard-panel dashboard-inset"
      >
        <div class="places-entry">
          <h2 ref="zonesHeading" tabindex="-1">Zones</h2>
          <button
            class="places-icon-button"
            type="button"
            aria-label="Add zone"
            @click="add()"
          >
            <AppIcon name="add" :size="22" />
          </button>
        </div>
        <div
          v-if="config.zones.length"
          class="places-grid two places-zone-filters"
        >
          <input
            v-model="search"
            type="search"
            aria-label="Search zones"
            placeholder="Search zones"
          />
          <select v-model="categoryFilter" aria-label="Filter zone category">
            <option value="">All categories</option>
            <option v-for="item in config.categories" :key="item">
              {{ item }}
            </option>
          </select>
        </div>
        <small
          >{{ filteredZones.length
          }}<template v-if="search || categoryFilter">
            of {{ config.zones.length }}</template
          >
          {{
            config.zones.length === 1 ? "saved place" : "saved places"
          }}</small
        >
        <ul v-if="filteredZones.length" class="places-list places-row-list">
          <li v-for="zone in filteredZones" :key="zone.id">
            <button
              type="button"
              class="places-row"
              :aria-label="'Edit ' + zone.name"
              @click="edit(zone)"
            >
              <AppIcon
                :name="zone.icon"
                class="places-place-icon"
                :style="{ color: zone.color }"
                :size="20"
              />
              <span class="places-row-label"
                ><strong>{{ zone.name }}</strong>
                <small
                  >{{ zone.radius }} m<template v-if="!zone.enabled">
                    · Disabled</template
                  ></small
                >
              </span>
              <AppIcon name="right" class="places-chevron" :size="16" />
            </button>
          </li>
        </ul>
        <p v-else-if="config.zones.length" class="muted">
          No matching zones.
          <button
            type="button"
            @click="
              search = '';
              categoryFilter = '';
            "
          >
            Clear filters
          </button>
        </p>
        <p v-else class="muted">
          Add a zone here, from the map, or from measurements in Settings.
        </p>
        <small>{{ selection }} of 20 device geofences selected</small>
      </section>
      <div class="dashboard-stack places-column">
        <section
          v-if="desktop"
          class="places-section places-panel dashboard-panel dashboard-inset places-zones-map"
        >
          <h2>Map</h2>
          <PlacesMap
            :zones="filteredZones"
            :street-map="config.settings.streetMap"
            :geometry="emptyGeometry"
          />
        </section>
        <section
          class="places-section places-panel dashboard-panel dashboard-inset"
        >
          <div class="places-disclosures">
            <PlacesDisclosure
              v-if="!desktop"
              label="View all on map"
              icon="pin"
              @toggle="showMap = $event"
            >
              <PlacesMap
                v-if="showMap"
                :zones="config.zones"
                :street-map="config.settings.streetMap"
                :geometry="emptyGeometry"
              />
            </PlacesDisclosure>
            <PlacesDisclosure label="Discover recurring places" icon="analysis">
              <p class="muted">
                Look for places with stationary measurements on at least three
                days in the last four weeks.
              </p>
              <button
                type="button"
                :disabled="busy"
                @click="
                  run(async () => {
                    suggested = (
                      await apiJson<{ items: Suggestion[] }>(
                        '/places/zones/suggestions',
                        { cache: 'no-store' },
                      )
                    ).items;
                  })
                "
              >
                Find recurring places
              </button>
              <ul v-if="suggested?.length" class="places-list">
                <li
                  v-for="item in suggested"
                  :key="coordinate(item)"
                  class="places-entry"
                >
                  <span>{{ coordinate(item) }} · {{ item.days }} days</span
                  ><button type="button" @click="add(item)">Review zone</button>
                </li>
              </ul>
              <p v-else-if="suggested" class="muted">
                No recurring places found.
              </p>
            </PlacesDisclosure>
            <PlacesDisclosure label="Categories" icon="settings">
              <ul v-if="config.ownCategories?.length" class="places-list">
                <li
                  v-for="name in config.ownCategories"
                  :key="name"
                  class="places-entry"
                >
                  <span>{{ name }}</span>
                  <RowMenu :label="'Actions for ' + name">
                    <button
                      type="button"
                      :disabled="busy"
                      @click="renameCategory(name)"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      class="danger"
                      :disabled="busy"
                      @click="removeCategory(name)"
                    >
                      Delete
                    </button>
                  </RowMenu>
                </li>
              </ul>
              <form class="places-form" @submit.prevent="category">
                <label
                  >New category<input
                    v-model.trim="newCategory"
                    required
                    maxlength="40" /></label
                ><button type="submit" :disabled="busy">Add category</button>
              </form>
            </PlacesDisclosure>
          </div>
        </section>
      </div>
    </div>
    <section
      v-if="draft"
      ref="editor"
      class="places-section places-panel dashboard-panel dashboard-inset"
    >
      <h2 ref="editorHeading" tabindex="-1">
        {{ editing ? "Edit zone" : "New zone" }}
      </h2>
      <form class="places-form places-zone-editor" @submit.prevent="save">
        <div class="places-zone-location">
          <ZoneAddressSearch :key="editing ?? 'new'" @select="choose" />
          <p v-if="draft.address" class="places-spotted">
            <AppIcon name="pin" :size="18" />{{ draft.address }}
          </p>
          <div class="places-actions">
            <button
              type="button"
              :disabled="!defaultCoordinate"
              @click="defaultCoordinate && place(defaultCoordinate)"
            >
              Use last known location
            </button>
            <button
              type="button"
              :aria-pressed="picking"
              @click="picking = !picking"
            >
              Select location on map
            </button>
          </div>
          <small v-if="picking" class="muted"
            >Tap the map or pan it and use the map center.<template
              v-if="!config.settings.streetMap"
            >
              Street names are available when you enable the street map in
              Places settings.</template
            ></small
          >
          <ZoneEditorMap
            v-if="position || picking"
            :point="position"
            :focus="focus"
            :nearby="defaultCoordinate ?? null"
            :zones="config.zones"
            :radius="draft.radius"
            :color="draft.color"
            :picking="picking"
            :street-map="config.settings.streetMap"
            @place="place"
            @move="move"
          />
        </div>
        <div class="places-zone-fields">
          <label
            >Name<input v-model.trim="draft.name" maxlength="60" required
          /></label>
          <label
            >Category<span class="zone-category-select"
              ><AppIcon
                :name="draft.icon"
                :size="21"
                :style="{ color: draft.color }"
              /><select
                v-model="draft.category"
                aria-label="Category"
                @change="categoryChanged"
              >
                <option v-for="category in config.categories" :key="category">
                  {{ category }}
                </option>
              </select></span
            ></label
          >
          <label class="zone-radius"
            ><span class="places-entry"
              ><span>Radius</span><output>{{ draft.radius }} m</output></span
            >
            <input
              type="range"
              min="0"
              max="100"
              :aria-valuetext="draft.radius + ' meters'"
              :value="radiusSlider"
              @input="
                draft.radius = fromSlider(
                  Number(($event.target as HTMLInputElement).value),
                )
              "
            />
          </label>
          <details
            class="places-details zone-advanced"
            :open="advanced"
            @toggle="advanced = ($event.target as HTMLDetailsElement).open"
          >
            <summary>Advanced settings</summary>
            <div class="places-grid two">
              <label
                >Latitude<input
                  v-model.number="draft.lat"
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  @change="updateCoordinates"
              /></label>
              <label
                >Longitude<input
                  v-model.number="draft.lon"
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  @change="updateCoordinates"
              /></label>
              <label
                >Radius (m)<input
                  v-model.number="draft.radius"
                  type="number"
                  min="30"
                  max="5000"
                  required
              /></label>
              <label
                >Icon<select v-model="draft.icon" aria-label="Icon">
                  <option v-for="icon in icons" :key="icon" :value="icon">
                    {{ icon }}
                  </option>
                </select></label
              >
            </div>
            <label
              >Color<input
                v-model="draft.color"
                type="color"
                aria-label="Color"
            /></label>
            <label
              >Notes<textarea
                v-model.trim="draft.notes"
                rows="2"
                maxlength="800"
              />
            </label>
            <label class="places-check"
              ><input v-model="draft.enabled" type="checkbox" /> Enable server
              zone</label
            >
            <label class="places-check"
              ><input
                v-model="draft.sync"
                type="checkbox"
                :disabled="!draft.enabled"
              />
              Include in device geofence sync</label
            >
            <label class="places-check"
              ><input v-model="draft.commute" type="checkbox" /> Count trips
              between Home and this zone as commuting</label
            >
          </details>
          <div class="places-actions">
            <button type="submit" class="primary" :disabled="busy || !position">
              Save zone</button
            ><button type="button" @click="draft = undefined">Cancel</button
            ><button
              v-if="selectedZone"
              type="button"
              :disabled="busy"
              @click="remove(selectedZone)"
            >
              Delete zone
            </button>
          </div>
        </div>
      </form>
    </section>
    <InlineNotice v-if="error" tone="error" role="alert">{{
      error
    }}</InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
  </div>
</template>

<style scoped>
h2[tabindex="-1"]:focus {
  outline: none;
}
.zone-advanced,
.zone-radius {
  width: 100%;
}
.zone-category-select {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.zone-category-select > svg {
  flex: 0 0 auto;
}
.zone-category-select > select {
  flex: 1;
}
.zone-radius output {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.zone-advanced > label {
  margin-top: 10px;
}
</style>
