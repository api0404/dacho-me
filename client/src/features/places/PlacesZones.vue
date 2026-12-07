<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import PlacesMap from "./PlacesMap.vue";
import { coordinate, emptyGeometry, type Config, type Coordinate, type Zone, type ZoneDraft } from "./model";

const props = defineProps<{ config: Config; seed?: Coordinate | null }>();
const emit = defineEmits<{ refresh: []; clearSeed: [] }>();
const defaultCoordinate = computed(() => props.config.devices.filter(device => device.lastLocation).sort((a, b) => b.lastLocation!.stamp - a.lastLocation!.stamp)[0]?.lastLocation);
const draft = ref<ZoneDraft>();
const editing = ref<string>();
const editor = ref<HTMLElement>();
const error = ref(""), notice = ref(""), busy = ref(false);
const newCategory = ref("");
type Suggestion = Coordinate & { days: number };
const suggested = ref<Suggestion[]>();
const icons = ["pin", "home", "education", "work", "training", "shopping", "leisure", "travel"];
const selection = computed(() => props.config.zones.filter(zone => zone.sync && zone.enabled).length);
function add(seed?: Coordinate) {
  editing.value = undefined;
  const point = seed ?? defaultCoordinate.value;
  draft.value = { name: "", category: "Other", lat: point?.lat ?? 0, lon: point?.lon ?? 0, radius: 150,
    color: "#769bc9", icon: "pin", notes: "", enabled: true, sync: false, commute: false };
  notice.value = ""; error.value = "";
  requestAnimationFrame(() => editor.value?.scrollIntoView({ block: "nearest" }));
}
function edit(zone: Zone) {
  const { name, category, lat, lon, radius, color, icon, notes, enabled, sync, commute } = zone;
  editing.value = zone.id;
  draft.value = { name, category, lat, lon, radius, color, icon, notes, enabled, sync, commute };
  error.value = ""; notice.value = "";
  requestAnimationFrame(() => editor.value?.scrollIntoView({ block: "nearest" }));
}
function consume() { if (props.seed) { add(props.seed); emit("clearSeed"); } }
onMounted(consume);
watch(() => props.seed, consume);
function move(point: Coordinate) {
  if (!draft.value) return;
  draft.value.lat = Math.round(point.lat * 1e6) / 1e6;
  draft.value.lon = Math.round(point.lon * 1e6) / 1e6;
}
async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ""; notice.value = "";
  try { await action(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "The request could not be completed."; }
  finally { busy.value = false; }
}
async function save() {
  await run(async () => {
    await apiJson(editing.value ? `/places/zones/${editing.value}` : "/places/zones", {
      method: editing.value ? "PUT" : "POST", body: JSON.stringify(draft.value),
    });
    notice.value = "Zone saved. History will use the updated boundary.";
    draft.value = undefined;
    emit("refresh");
  });
}
async function remove(zone: Zone) {
  if (!confirm(`Delete ${zone.name}? History will be reclassified. If it is on your phone, also remove the region in OwnTracks.`)) return;
  await run(async () => {
    await apiJson(`/places/zones/${zone.id}`, { method: "DELETE" });
    if (editing.value === zone.id) draft.value = undefined;
    notice.value = "Zone deleted.";
    emit("refresh");
  });
}
async function category() {
  await run(async () => {
    await apiJson("/places/categories", { method: "POST", body: JSON.stringify({ name: newCategory.value }) });
    newCategory.value = "";
    notice.value = "Category added.";
    emit("refresh");
  });
}
</script>

<template>
  <div class="places-stack">
    <section class="places-section">
      <div class="places-entry"><h2>Zones</h2><button class="primary" type="button" @click="add()">Add zone</button></div>
      <p class="muted">{{ selection }} of 20 selected for device monitoring. All enabled zones can classify history on the server.</p>
      <PlacesMap v-if="config.zones.length && !draft" :zones="config.zones" :street-map="config.settings.streetMap" :geometry="emptyGeometry" />
      <ul v-if="config.zones.length" class="places-list">
        <li v-for="zone in config.zones" :key="zone.id">
          <div class="places-entry">
            <div class="places-spotted"><AppIcon :name="zone.icon" :size="19" :style="{ color: zone.color }" /><div><strong>{{ zone.name }}</strong>
              <small>{{ zone.category }} · {{ zone.radius }} m · {{ zone.enabled ? (zone.sync ? 'Selected for device sync' : 'Server zone') : 'Disabled' }}</small></div></div>
            <div class="places-actions"><button type="button" :aria-label="'Edit ' + zone.name" @click="edit(zone)">Edit</button><button type="button" :aria-label="'Delete ' + zone.name" :disabled="busy" @click="remove(zone)">Delete</button></div>
          </div>
          <small v-if="zone.notes">{{ zone.notes }}</small>
        </li>
      </ul>
      <p v-else class="muted">Add a zone here or start from a measurement in History.</p>
    </section>
    <section v-if="draft" ref="editor" class="places-section">
      <h2>{{ editing ? 'Edit zone' : 'New zone' }}</h2>
      <PlacesMap :key="editing ?? 'new'" :street-map="config.settings.streetMap" :geometry="emptyGeometry" :zones="[]" :editing="draft" @move="move" />
      <form class="places-form" @submit.prevent="save">
        <div class="places-grid two">
          <label>Name<input v-model.trim="draft.name" maxlength="60" required></label>
          <label>Category<select v-model="draft.category"><option v-for="category in config.categories" :key="category">{{ category }}</option></select></label>
          <label>Latitude<input v-model.number="draft.lat" type="number" step="any" min="-90" max="90" required></label>
          <label>Longitude<input v-model.number="draft.lon" type="number" step="any" min="-180" max="180" required></label>
          <label>Radius (m)<input v-model.number="draft.radius" type="number" min="30" max="5000" required></label>
          <label>Icon<select v-model="draft.icon"><option v-for="icon in icons" :key="icon" :value="icon">{{ icon }}</option></select></label>
        </div>
        <label>Adjust radius<input :value="Math.min(draft.radius, 1000)" type="range" min="30" max="1000" @input="draft.radius = Number(($event.target as HTMLInputElement).value)"></label>
        <label>Color<input v-model="draft.color" type="color"></label>
        <label>Notes<textarea v-model.trim="draft.notes" rows="2" maxlength="800" /></label>
        <label class="places-check"><input v-model="draft.enabled" type="checkbox"> Enable server zone</label>
        <label class="places-check"><input v-model="draft.sync" type="checkbox" :disabled="!draft.enabled"> Include in device geofence sync</label>
        <label class="places-check"><input v-model="draft.commute" type="checkbox"> Count trips between Home and this zone as commuting</label>
        <div class="places-actions"><button type="submit" class="primary" :disabled="busy">Save zone</button><button type="button" @click="draft = undefined">Cancel</button></div>
      </form>
    </section>
    <section class="places-section">
      <h2>Suggestions</h2>
      <p class="muted">Look for places with stationary measurements on at least three days in the last four weeks.</p>
      <button type="button" :disabled="busy" @click="run(async () => { suggested = (await apiJson<{ items: Suggestion[] }>('/places/zones/suggestions', { cache: 'no-store' })).items; })">Find recurring places</button>
      <ul v-if="suggested?.length" class="places-list">
        <li v-for="item in suggested" :key="coordinate(item)" class="places-entry"><span>{{ coordinate(item) }} · {{ item.days }} days</span><button type="button" @click="add(item)">Review zone</button></li>
      </ul>
      <p v-else-if="suggested" class="muted">No recurring places found.</p>
    </section>
    <section class="places-section">
      <h2>Categories</h2>
      <form class="places-form" @submit.prevent="category"><label>New category<input v-model.trim="newCategory" required maxlength="40"></label><button type="submit" :disabled="busy">Add category</button></form>
    </section>
    <InlineNotice v-if="error" tone="error" role="alert">{{ error }}</InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
  </div>
</template>
