<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import { locationUrl } from "../../shared/navigation";
import { signInUrl } from "../../shared/session";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PlacesMap from "./PlacesMap.vue";
import PlacesTimeline from "./PlacesTimeline.vue";
import PlacesMobility from "./PlacesMobility.vue";
import PlacesZones from "./PlacesZones.vue";
import PlacesSettings from "./PlacesSettings.vue";
import { coordinate, daysAfter, duration, emptyGeometry, stampLabel, type Analysis, type Bounds, type Config,
  type Coordinate, type Geometry, type Measurement, type Overview, type Point, type TimelineItem, type Visit } from "./model";
import "./places.css";

const tabs = ["Overview", "History", "Zones", "Settings"] as const;
const tab = computed(() => tabs.find(item => "#" + item.toLowerCase() === locationUrl.value.hash) ?? "Overview");
const config = ref<Config>(), overview = ref<Overview>(), analysis = ref<Analysis>();
const geometry = ref<Geometry>(emptyGeometry);
const timeline = ref<TimelineItem[]>([]), nextTimeline = ref<number | null>(null);
const raw = ref<Measurement[]>(), nextRaw = ref<string | null>(null);
const selectedPoint = ref<Point>(), seed = ref<Coordinate | null>(null);
const from = ref(""), to = ref(""), preset = ref("day"), device = ref(""), zone = ref(""), category = ref("");
const loading = ref(true), error = ref(""), historyError = ref(""), rawBusy = ref(false), timelineBusy = ref(false);
const filterVersion = ref(0);
let read: AbortController | undefined, mapRequest: AbortController | undefined;
let active = false;
type Match = { id: string; name: string; zone: string; start: number; workout: number; visit: number; method: string };
const training = ref<{ available: boolean; matches: Match[] }>(), trainingBusy = ref(false);
const zoneFor = (id?: string) => config.value?.zones.find(item => item.id === id);
const zoneName = (id: string) => zoneFor(id)?.name ?? "Unknown zone";
const stamp = (value: number) => stampLabel(value, config.value?.settings.timezone ?? "UTC");
const time = (value: number) => new Intl.DateTimeFormat(undefined, { timeZone: config.value?.settings.timezone, timeStyle: "short" }).format(value);
const query = computed(() => new URLSearchParams(Object.entries({
  from: from.value, to: to.value, device: device.value, zone: zone.value, category: category.value,
}).filter(([, value]) => !!value)));
const mapZones = computed(() => config.value?.zones.filter(item => item.enabled &&
  (tab.value !== "History" || (!zone.value || item.id === zone.value) && (!category.value || item.category === category.value))) ?? []);
const last = computed(() => {
  const sources = config.value?.devices.filter(item => item.lastLocation).map(item => item.lastLocation!) ?? [];
  return sources.sort((a, b) => b.stamp - a.stamp)[0] ?? null;
});
const reporting = computed(() => config.value?.devices.filter(item => item.status === "Reporting").length ?? 0);
const place = computed(() => overview.value?.today.lastPlace ?? overview.value?.recentVisits[0] ?? null);
const heading = computed(() => place.value ? zoneName(place.value.zoneId) : "Unknown place");
function visitDetail(visit: Visit) {
  if (visit.open && visit.end === visit.start) return "Recent arrival · Awaiting another fix";
  return duration(visit.end - visit.start) + (visit.open ? " observed · Last seen " + time(visit.end) : visit.method === "confirmed" ? " · Confirmed" : " · Inferred");
}
function historyPath(path: string) { return path + "?" + query.value.toString(); }
function range() {
  const today = config.value?.today;
  if (!today || preset.value === "custom") return;
  to.value = today;
  from.value = preset.value === "month" ? today.slice(0, 7) + "-01" : preset.value === "week" ?
    daysAfter(today, -((new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7)) : today;
}
async function configure(signal?: AbortSignal) {
  config.value = await apiJson<Config>("/places/config", { signal, cache: "no-store" });
  if (!from.value) range();
}
async function refresh() {
  if (!active) return;
  read?.abort();
  const controller = read = new AbortController();
  loading.value = !config.value || (tab.value === "Overview" && !overview.value);
  error.value = "";
  try {
    await loadAccess();
    if (controller.signal.aborted) return;
    if (!appUser.value) { location.replace(signInUrl(true)); return; }
    await configure(controller.signal);
    if (tab.value === "Overview")
      overview.value = await apiJson<Overview>("/places/overview", { signal: controller.signal, cache: "no-store" });
    if (tab.value === "History") await history();
  } catch (cause) {
    if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : "Could not load Places.";
  } finally { if (!controller.signal.aborted) loading.value = false; }
}
async function history() {
  if (!active || !from.value || !to.value) return;
  const version = ++filterVersion.value;
  selectedPoint.value = undefined;
  historyError.value = ""; analysis.value = undefined; raw.value = undefined; rawBusy.value = false; timelineBusy.value = false; training.value = undefined; trainingBusy.value = false;
  timeline.value = []; nextTimeline.value = null; geometry.value = emptyGeometry;
  try {
    const [stats, events, shapes] = await Promise.all([
      apiJson<Analysis>(historyPath("/places/history"), { cache: "no-store" }),
      apiJson<{ items: TimelineItem[]; next: number | null }>(historyPath("/places/timeline"), { cache: "no-store" }),
      fetchMap(),
    ]);
    if (version !== filterVersion.value) return;
    analysis.value = stats; timeline.value = events.items; nextTimeline.value = events.next; geometry.value = shapes;
  } catch (cause) {
    if (version === filterVersion.value) historyError.value = cause instanceof Error ? cause.message : "Could not load history.";
  }
}
function fetchMap(bounds?: Bounds, signal?: AbortSignal) {
  const coordinates = tab.value === "Overview" && config.value ? { from: daysAfter(config.value.today, -2), to: config.value.today } : Object.fromEntries(query.value);
  return apiJson<Geometry>("/places/map", { method: "POST", cache: "no-store", signal, body: JSON.stringify({ ...coordinates, bounds }) });
}
async function viewport(bounds?: Bounds) {
  mapRequest?.abort();
  const controller = mapRequest = new AbortController();
  const page = tab.value;
  try {
    const shapes = await fetchMap(bounds, controller.signal);
    if (controller.signal.aborted || tab.value !== page) return;
    if (page === "Overview" && overview.value) overview.value.map = shapes;
    if (page === "History") geometry.value = shapes;
  } catch (cause) {
    if (!controller.signal.aborted) historyError.value = cause instanceof Error ? cause.message : "Could not load this map area.";
  }
}
async function moreTimeline() {
  const version = filterVersion.value;
  timelineBusy.value = true; historyError.value = "";
  try {
    const result = await apiJson<{ items: TimelineItem[]; next: number | null }>(historyPath("/places/timeline") + "&offset=" + nextTimeline.value, { cache: "no-store" });
    if (version === filterVersion.value) { timeline.value.push(...result.items); nextTimeline.value = result.next; }
  } catch (cause) {
    if (version === filterVersion.value) historyError.value = cause instanceof Error ? cause.message : "Could not load the timeline.";
  } finally { if (version === filterVersion.value) timelineBusy.value = false; }
}
async function measurements() {
  const version = filterVersion.value;
  rawBusy.value = true; historyError.value = "";
  try {
    const result = await apiJson<{ items: Measurement[]; next: string | null }>(historyPath("/places/measurements") +
      (raw.value && nextRaw.value ? "&cursor=" + encodeURIComponent(nextRaw.value) : ""), { cache: "no-store" });
    if (version === filterVersion.value) { raw.value = [...(raw.value ?? []), ...result.items]; nextRaw.value = result.next; }
  } catch (cause) {
    if (version === filterVersion.value) historyError.value = cause instanceof Error ? cause.message : "Could not load measurements.";
  } finally { if (version === filterVersion.value) rawBusy.value = false; }
}
async function workouts() {
  const version = filterVersion.value;
  trainingBusy.value = true; historyError.value = "";
  try {
    const result = await apiJson<NonNullable<typeof training.value>>(historyPath("/places/training"), { cache: "no-store" });
    if (version === filterVersion.value) training.value = result;
  } catch (cause) {
    if (version === filterVersion.value) historyError.value = cause instanceof Error ? cause.message : "Could not compare workouts.";
  } finally { if (version === filterVersion.value) trainingBusy.value = false; }
}
function newZone(point: Coordinate) {
  seed.value = { lat: point.lat, lon: point.lon };
  location.hash = "zones";
}
function start() {
  if (active) return;
  active = true;
  window.addEventListener("dacho:resume", refresh);
  void refresh();
}
function stop() {
  active = false;
  filterVersion.value++;
  read?.abort(); mapRequest?.abort();
  window.removeEventListener("dacho:resume", refresh);
}
onMounted(start); onActivated(start); onDeactivated(stop); onUnmounted(stop);
watch(tab, () => { selectedPoint.value = undefined; historyError.value = ""; void refresh(); });
</script>

<template>
  <main class="places-page dashboard-page page-grid site-frame">
    <PageHeader title="Places" />
    <PageTabs label="Places">
      <a v-for="item in tabs" :key="item" :href="'/places#' + item.toLowerCase()" :aria-current="tab === item ? 'page' : undefined">{{ item }}</a>
    </PageTabs>
    <div class="page-body places-stack">
      <InlineNotice v-if="error" tone="error" role="alert">{{ error }} <button type="button" @click="refresh">Retry</button></InlineNotice>
      <LoadingSkeleton v-if="loading && !error" layout="list" label="Loading Places…" />
      <template v-if="config">
        <template v-if="tab === 'Overview' && overview">
          <section class="places-section">
            <div class="places-entry places-current">
              <div class="places-spotted"><AppIcon class="places-place-icon" :name="place ? zoneFor(place.zoneId)?.icon ?? 'pin' : 'pin'" :size="26" /><div><p class="muted">{{ place ? (overview.today.current ? 'Current place estimate' : 'Most recent visit') : 'Last known place' }}</p>
                <h2>{{ heading }}</h2>
                <small v-if="place">{{ visitDetail(place) }}</small>
                <small v-if="last">Last fix {{ stamp(last.stamp) }}<template v-if="!place"> · {{ coordinate(last) }}</template></small>
              </div></div>
              <a :class="['places-status', { reporting }]" href="/places#settings">{{ reporting ? (reporting === 1 ? 'Reporting' : reporting + ' reporting') : config.devices.length ? 'No recent reports' : 'Connect device' }}</a>
            </div>
            <PlacesMap :street-map="config.settings.streetMap" :geometry="overview.map" :zones="mapZones" :active-point="selectedPoint?.id" @select="selectedPoint = $event" @viewport="viewport" @reset="viewport()" />
            <p v-if="selectedPoint" class="places-entry"><span>{{ stamp(selectedPoint.stamp) }} · {{ coordinate(selectedPoint) }}</span><button type="button" @click="newZone(selectedPoint)">Create zone here</button></p>
            <p v-if="!last" class="muted">Connect OwnTracks and publish a location to start your history.</p>
          </section>
          <section class="places-section">
            <div class="places-entry"><h2>Today</h2><small>{{ overview.today.sampleCount }} fixes · {{ config.settings.timezone }}</small></div>
            <PlacesTimeline :analysis="overview.today" :zones="config.zones" />
            <dl class="places-metrics">
              <div v-for="item in overview.today.byCategory.slice(0, 7)" :key="item.name"><dt>{{ item.name }}</dt><dd>{{ duration(item.duration) }}</dd></div>
              <div v-if="overview.today.mobility.travelDuration"><dt>Estimated travel</dt><dd>{{ duration(overview.today.mobility.travelDuration) }}</dd></div>
              <div><dt>Visits</dt><dd>{{ overview.today.periods.count }}</dd></div>
            </dl>
          </section>
          <section class="places-section">
            <div class="places-entry"><h2>Recent visits</h2><a href="/places#history">History</a></div>
            <ul v-if="overview.recentVisits.length" class="places-list">
              <li v-for="visit in overview.recentVisits" :key="`${visit.zoneId}-${visit.start}`" class="places-entry">
                <div class="places-spotted"><AppIcon :name="zoneFor(visit.zoneId)?.icon ?? 'pin'" :style="{ color: zoneFor(visit.zoneId)?.color }" :size="19" /><div><strong>{{ zoneName(visit.zoneId) }}</strong><small>{{ visitDetail(visit) }}</small></div></div>
                <small>{{ stamp(visit.start) }}</small>
              </li>
            </ul>
            <p v-else class="muted">Visits appear when a device reports a geofence transition or enough reliable fixes in a zone.</p>
          </section>
          <section class="places-section">
            <h2>Mobility</h2>
            <details class="places-details"><summary>Today</summary><PlacesMobility :data="overview.today.mobility" /></details>
            <details class="places-details"><summary>Last seven days · {{ overview.weekly.sampleCount }} fixes</summary><PlacesMobility :data="overview.weekly.mobility" /></details>
          </section>
        </template>

        <template v-if="tab === 'History'">
          <section class="places-section">
            <form class="places-form" @submit.prevent="history">
              <div class="places-grid two">
                <label>Range<select v-model="preset" @change="range(); if (preset !== 'custom') history()"><option value="day">Today</option><option value="week">This week</option><option value="month">This month</option><option value="custom">Custom</option></select></label>
                <label>Device<select v-model="device" @change="history"><option value="">All devices</option><option v-for="item in config.devices" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
                <label>From<input type="date" v-model="from" required @change="preset = 'custom'"></label>
                <label>Through<input type="date" v-model="to" :min="from" required @change="preset = 'custom'"></label>
                <label>Zone<select v-model="zone" @change="history"><option value="">All zones</option><option v-for="item in config.zones" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
                <label>Category<select v-model="category" @change="history"><option value="">All categories</option><option v-for="item in config.categories" :key="item">{{ item }}</option></select></label>
              </div>
              <button type="submit">Apply date range</button>
            </form>
            <InlineNotice v-if="historyError" tone="error" role="alert">{{ historyError }}</InlineNotice>
          </section>
          <LoadingSkeleton v-if="!analysis && !historyError" layout="list" label="Loading history…" />
          <template v-if="analysis">
            <section class="places-section">
              <PlacesMap :street-map="config.settings.streetMap" :geometry="geometry" :zones="mapZones" :active-point="selectedPoint?.id" @select="selectedPoint = $event" @viewport="viewport" @reset="viewport()" />
              <p v-if="selectedPoint" class="places-entry"><span>{{ stamp(selectedPoint.stamp) }} · {{ coordinate(selectedPoint) }}</span><button type="button" @click="newZone(selectedPoint)">Create zone here</button></p>
              <p class="muted places-note">Dashed lines estimate short connections between measured fixes.</p>
              <PlacesTimeline :analysis="analysis" :zones="config.zones" />
            </section>
            <section class="places-section">
              <h2>Timeline</h2>
              <p v-if="!timeline.length" class="muted">No timeline in this range.</p>
              <ul v-else class="places-list">
                <li v-for="(item, index) in timeline" :key="`${item.start}-${index}`" class="places-entry">
                  <div v-if="item.type === 'visit' && 'deviceId' in item"><strong>{{ zoneName(item.zoneId) }}</strong><small>{{ visitDetail(item) }}</small></div>
                  <div v-else-if="item.type === 'trip' && 'from' in item"><strong>{{ zoneName(item.from) }} → {{ zoneName(item.to) }}</strong><small>{{ duration(item.end - item.start) }} · {{ item.commute ? 'Estimated commute' : 'Estimated travel' }}</small></div>
                  <div v-else><span class="muted">{{ zone || category ? 'Unknown or outside filters' : 'Unknown' }}</span><small>{{ duration(item.end - item.start) }}</small></div>
                  <div class="places-actions"><small>{{ stamp(item.start) }}</small>
                    <button v-if="item.type === 'visit' && 'deviceId' in item && zoneFor(item.zoneId)" type="button" @click="newZone(zoneFor(item.zoneId)!)">Use location</button></div>
                </li>
              </ul>
              <button v-if="nextTimeline !== null" type="button" :disabled="timelineBusy" @click="moreTimeline">Load more timeline entries</button>
            </section>
            <section class="places-section">
              <h2>Time and mobility</h2>
              <details class="places-details"><summary>Time by category and zone</summary>
                <dl class="places-metrics"><div v-for="item in analysis.byCategory" :key="item.name"><dt>{{ item.name }}</dt><dd>{{ duration(item.duration) }}</dd></div></dl>
                <ul class="places-list">
                  <li v-for="item in analysis.byZone" :key="item.id" class="places-entry"><div><strong>{{ item.name }}</strong><small>{{ item.count }} visits · {{ duration(item.average) }} average<template v-if="item.arrival && item.departure"> · Typically {{ item.arrival }}–{{ item.departure }}</template></small></div><strong>{{ duration(item.duration) }}</strong></li>
                </ul>
              </details>
              <details class="places-details"><summary>Daily, weekly and monthly comparison</summary>
                <dl class="places-metrics">
                  <div v-if="analysis.periods.weekdayAverage !== null"><dt>Average weekday in zones</dt><dd>{{ duration(analysis.periods.weekdayAverage) }}</dd></div>
                  <div v-if="analysis.periods.weekendAverage !== null"><dt>Average weekend day in zones</dt><dd>{{ duration(analysis.periods.weekendAverage) }}</dd></div>
                </dl>
                <ul class="places-list">
                  <li v-for="[week, value] in analysis.periods.weeks" :key="week" class="places-entry"><span>Week of {{ week }}</span><strong>{{ duration(value) }} in zones</strong></li>
                  <li v-for="[month, value] in analysis.periods.months" :key="month" class="places-entry"><span>{{ month }}</span><strong>{{ duration(value) }} in zones</strong></li>
                </ul>
                <details class="places-details"><summary>By day</summary><ul class="places-list"><li v-for="day in analysis.periods.daily" :key="day.day" class="places-entry"><span>{{ day.day }}</span><small>{{ duration(day.known) }} in zones · {{ duration(day.unknown) }} unknown</small></li></ul></details>
              </details>
              <details class="places-details"><summary>Estimated trips and observed distance</summary><PlacesMobility :data="analysis.mobility" /></details>
              <details v-if="config.trainingAvailable" class="places-details"><summary>Boostcamp workout comparison</summary>
                <p class="muted">Matches timed workouts fully contained in a visit to a Training zone.</p>
                <button v-if="!training" type="button" :disabled="trainingBusy" @click="workouts">Compare workouts</button>
                <p v-else-if="!training.available">No available Training log.</p>
                <p v-else-if="!training.matches.length">No matching workouts in this range.</p>
                <ul v-else class="places-list"><li v-for="match in training.matches" :key="match.id" class="places-entry">
                  <div><a :href="'/training?session=' + encodeURIComponent(match.id)">{{ match.name }}</a><small>{{ match.zone }} · {{ stamp(match.start) }}</small></div>
                  <small>{{ duration(match.workout) }} workout · {{ duration(match.visit) }} visit ({{ match.method }})</small>
                </li></ul>
              </details>
            </section>
            <section class="places-section">
              <details class="places-details"><summary>Location measurements · {{ analysis.sampleCount }} fixes</summary>
                <button v-if="!raw" type="button" :disabled="rawBusy" @click="measurements">Show measurements</button>
                <template v-else>
                  <p v-if="!raw.length" class="muted">No measurements in this page.</p>
                  <ul v-else class="places-list"><li v-for="event in raw" :key="event.id" class="places-entry">
                    <div><strong>{{ event.kind === 'transition' ? (event.transition ?? 'Transition') + (event.region ? ' · ' + event.region : '') : event.lat === null ? 'Location' : coordinate({ lat: event.lat, lon: event.lon! }) }}</strong>
                    <small>{{ stamp(event.stamp) }} · {{ config.devices.find(item => item.id === event.device_id)?.name ?? 'Device' }}<template v-if="event.accuracy !== null"> · ±{{ event.accuracy }} m</template></small></div>
                    <button v-if="event.lat !== null && event.lon !== null" type="button" @click="newZone({ lat: event.lat, lon: event.lon })">Create zone</button>
                  </li></ul>
                  <button v-if="nextRaw" type="button" :disabled="rawBusy" @click="measurements">Load more measurements</button>
                </template>
              </details>
            </section>
          </template>
        </template>
        <PlacesZones v-if="tab === 'Zones'" :config="config" :seed="seed" @clear-seed="seed = null" @refresh="refresh" />
        <PlacesSettings v-if="tab === 'Settings'" :config="config" @refresh="refresh" />
      </template>
    </div>
  </main>
</template>
