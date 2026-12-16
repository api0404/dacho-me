<script setup lang="ts">
import DateRangePicker from "../../shared/DateRangePicker.vue";
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import { locationUrl } from "../../shared/navigation";
import { signInUrl } from "../../shared/session";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import PageTabs from "../../shared/PageTabs.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PlacesDistribution from "./PlacesDistribution.vue";
import PlacesHistoryAnalysis from "./PlacesHistoryAnalysis.vue";
import PlacesDiagnostics from "./PlacesDiagnostics.vue";
import PlacesMap from "./PlacesMap.vue";
import PlacesTimeline from "./PlacesTimeline.vue";
import PlacesMobility from "./PlacesMobility.vue";
import PlacesZones from "./PlacesZones.vue";
import PlacesSettings from "./PlacesSettings.vue";
import {
  coordinate,
  daysAfter,
  duration,
  emptyGeometry,
  stampLabel,
  type Analysis,
  type Bounds,
  type Config,
  type Coordinate,
  type Geometry,
  type Overview,
  type Point,
  type TimelineItem,
  type Visit,
} from "./model";
import {
  ongoingVisit,
  isTrailingUnknown,
  locationSegmentLabel,
  segmentDuration,
  segmentEvidence,
  canCreateZoneAt,
  reconstructedTime,
} from "./model";
import "./places.css";

const tabs = ["Overview", "History", "Zones", "Settings"] as const;
const tab = computed(
  () =>
    tabs.find((item) => "#" + item.toLowerCase() === locationUrl.value.hash) ??
    "Overview",
);
const config = ref<Config>(),
  overview = ref<Overview>(),
  analysis = ref<Analysis>();
const geometry = ref<Geometry>(emptyGeometry);
const timeline = ref<TimelineItem[]>([]),
  nextTimeline = ref<number | null>(null);
const mobilityPeriod = ref<"Today" | "Week">("Today");
const selectedPoint = ref<Point>(),
  seed = ref<Coordinate | null>(null);
const from = ref(""),
  to = ref(""),
  preset = ref("day"),
  device = ref(""),
  zone = ref(""),
  category = ref("");
const historyFilters = ref(false),
  historyMap = ref(false),
  mapLoaded = ref(false),
  mapBusy = ref(false),
  mapError = ref("");
const expandedVisit = ref<string>();
const filterSheet = ref<InstanceType<typeof AppSheet>>();
const pendingFilters = ref({
  from: "",
  to: "",
  device: "",
  zone: "",
  category: "",
});
const rangeModes = ["Day", "Week", "Month"] as const;
const linkedDay = () => { const day=locationUrl.value.searchParams.get("day"); return day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) ? day : ""; };
const anchor = ref(linkedDay());
const loading = ref(true),
  error = ref(""),
  historyError = ref(""),
  timelineBusy = ref(false);
const filterVersion = ref(0);
let read: AbortController | undefined, mapRequest: AbortController | undefined;
let active = false;

const zoneFor = (id?: string) =>
  config.value?.zones.find((item) => item.id === id);
const zoneName = (id: string) => zoneFor(id)?.name ?? "Unknown zone";
const stamp = (value: number) =>
  stampLabel(value, config.value?.settings.timezone ?? "UTC");
const time = (value: number) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: config.value?.settings.timezone,
    timeStyle: "short",
  }).format(value);
function recentVisitStart(value: number) {
  const localDay = new Intl.DateTimeFormat("sv-SE", {
    timeZone: config.value?.settings.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
  return localDay === config.value?.today ? time(value) : stamp(value);
}
function compactDuration(value: number) {
  return duration(value)
    .replace(/(\d+) h/g, "$1h")
    .replace(/(\d+) min/g, "$1m");
}
const query = computed(
  () =>
    new URLSearchParams(
      Object.entries({
        from: from.value,
        to: to.value,
        device: device.value,
        zone: zone.value,
        category: category.value,
      }).filter(([, value]) => !!value),
    ),
);
const mapZones = computed(
  () =>
    config.value?.zones.filter(
      (item) =>
        item.enabled &&
        (tab.value !== "History" ||
          ((!zone.value || item.id === zone.value) &&
            (!category.value || item.category === category.value))),
    ) ?? [],
);
const last = computed(() => {
  const sources =
    config.value?.devices
      .filter((item) => item.lastLocation)
      .map((item) => item.lastLocation!) ?? [];
  return sources.sort((a, b) => b.stamp - a.stamp)[0] ?? null;
});
const reporting = computed(
  () =>
    config.value?.devices.filter((item) => item.status === "Reporting")
      .length ?? 0,
);
const place = computed(
  () =>
    overview.value?.today.lastPlace ?? overview.value?.recentVisits[0] ?? null,
);
const heading = computed(() =>
  place.value ? zoneName(place.value.zoneId) : "Unknown place",
);
function visitDetail(visit: Visit) {
  if (visit.open && visit.end === visit.start)
    return "Recent arrival · Awaiting another fix";
  const reconstructed = reconstructedTime(visit);
  return (
    duration(visit.end - visit.start) +
    (reconstructed
      ? " · " + duration(reconstructed) + " reconstructed"
      : visit.open
        ? " observed"
        : visit.method === "confirmed"
          ? " · Confirmed"
          : " · Inferred") +
    (visit.open ? " · Last seen " + time(visit.end) : "")
  );
}
// The independently requested timeline can end a few milliseconds later than
// the summary. Match its trailing unknown span by evidence boundary and tolerance.
const pendingVisit = computed(() => {
  const data = analysis.value;
  const visit = ongoingVisit(data);
  if (
    !data ||
    !visit ||
    !zoneFor(visit.zoneId)?.enabled ||
    !timeline.value.some(
      (item) =>
        item.type === "visit" &&
        item.open &&
        item.deviceId === visit.deviceId &&
        item.zoneId === visit.zoneId &&
        item.end === visit.end,
    ) ||
    !timeline.value.some((item) => isTrailingUnknown(item, visit, data.end)) ||
    timeline.value.some(
      (item) => item.type !== "unknown" && item.start >= visit.end,
    )
  )
    return undefined;
  return visit;
});
const visibleTimeline = computed(() =>
  timeline.value.filter(
    (item) =>
      !(
        pendingVisit.value &&
        analysis.value &&
        isTrailingUnknown(item, pendingVisit.value, analysis.value.end)
      ),
  ),
);
const overviewPending = computed(() => ongoingVisit(overview.value?.today));
function overviewVisitDuration(visit: Visit) {
  const estimated = reconstructedTime(visit) > 0 || visit.method === "inferred";
  return (estimated ? "≈ " : "") + duration(visit.end - visit.start);
}
const visitKey = (visit: Visit) =>
  [visit.deviceId, visit.zoneId, visit.start, visit.end].join(":");
const isPending = (visit: Visit) =>
  !!pendingVisit.value &&
  visit.open &&
  visit.deviceId === pendingVisit.value.deviceId &&
  visit.zoneId === pendingVisit.value.zoneId &&
  visit.end === pendingVisit.value.end;
function toggleVisit(visit: Visit) {
  const key = visitKey(visit);
  expandedVisit.value = expandedVisit.value === key ? undefined : key;
}
function historyPath(path: string) {
  return path + "?" + query.value.toString();
}
const displayDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(
    new Date(day + "T00:00:00Z"),
  );
const rangeLabel = computed(() => {
  if (!from.value || !to.value) return "";
  if (preset.value === "month")
    return displayDay(from.value, { month: "long", year: "numeric" });
  if (from.value === to.value)
    return displayDay(from.value, {
      weekday: "long",
      day: "numeric",
      month: "short",
    });
  return displayDay(from.value) + " – " + displayDay(to.value);
});
const canAdvance = computed(
  () => !!config.value && to.value < config.value.today,
);
function range() {
  const today = config.value?.today;
  if (!today || preset.value === "custom") return;
  const day = anchor.value || today;
  if (preset.value === "month") {
    from.value = day.slice(0, 7) + "-01";
    const end = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0))
      .toISOString()
      .slice(0, 10);
    to.value = end < today ? end : today;
  } else if (preset.value === "week") {
    from.value = daysAfter(
      day,
      -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7),
    );
    const end = daysAfter(from.value, 6);
    to.value = end < today ? end : today;
  } else from.value = to.value = day;
}
function chooseRange(mode: string) {
  if (preset.value === "custom") anchor.value = to.value;
  preset.value = mode.toLowerCase();
  range();
  void history();
}
function moveRange(direction: number) {
  if (
    !config.value ||
    preset.value === "custom" ||
    (direction > 0 && !canAdvance.value)
  )
    return;
  const day = from.value;
  const next =
    preset.value === "month"
      ? new Date(
          Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + direction, 1),
        )
          .toISOString()
          .slice(0, 10)
      : daysAfter(day, direction * (preset.value === "week" ? 7 : 1));
  anchor.value = next > config.value.today ? config.value.today : next;
  range();
  void history();
}
function toggleHistoryFilters() {
  if (!historyFilters.value)
    pendingFilters.value = {
      from: from.value,
      to: to.value,
      device: device.value,
      zone: zone.value,
      category: category.value,
    };
  historyFilters.value = !historyFilters.value;
}
function applyHistoryFilters() {
  const values = pendingFilters.value;
  if (values.from !== from.value || values.to !== to.value)
    preset.value = "custom";
  from.value = values.from;
  to.value = values.to;
  device.value = values.device;
  zone.value = values.zone;
  category.value = values.category;
  filterSheet.value?.dismiss();
  historyFilters.value = false;
  void history();
}
async function configure(signal?: AbortSignal) {
  config.value = await apiJson<Config>("/places/config", {
    signal,
    cache: "no-store",
  });
  if (!anchor.value || anchor.value > config.value.today) anchor.value = config.value.today;
  if (!from.value) range();
}
async function refresh() {
  if (!active) return;
  read?.abort();
  const controller = (read = new AbortController());
  loading.value =
    !config.value || (tab.value === "Overview" && !overview.value);
  error.value = "";
  try {
    await loadAccess();
    if (controller.signal.aborted) return;
    if (!appUser.value) {
      location.replace(signInUrl(true));
      return;
    }
    await configure(controller.signal);
    if (tab.value === "Overview")
      overview.value = await apiJson<Overview>("/places/overview", {
        signal: controller.signal,
        cache: "no-store",
      });
    if (tab.value === "History") await history();
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "Could not load Places.";
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}
async function history() {
  if (!active || !from.value || !to.value) return;
  const version = ++filterVersion.value;
  mapRequest?.abort();
  mapLoaded.value = false;
  mapBusy.value = false;
  mapError.value = "";
  selectedPoint.value = undefined;
  expandedVisit.value = undefined;
  historyError.value = "";
  analysis.value = undefined;
  timelineBusy.value = false;
  timeline.value = [];
  nextTimeline.value = null;
  geometry.value = emptyGeometry;
  try {
    const [stats, events] = await Promise.all([
      apiJson<Analysis>(historyPath("/places/history"), { cache: "no-store" }),
      apiJson<{ items: TimelineItem[]; next: number | null }>(
        historyPath("/places/timeline"),
        { cache: "no-store" },
      ),
    ]);
    if (version !== filterVersion.value) return;
    analysis.value = stats;
    timeline.value = events.items;
    nextTimeline.value = events.next;
    if (historyMap.value) void viewport();
  } catch (cause) {
    if (version === filterVersion.value)
      historyError.value =
        cause instanceof Error ? cause.message : "Could not load history.";
  }
}
function fetchMap(bounds?: Bounds, signal?: AbortSignal) {
  const coordinates =
    tab.value === "Overview" && config.value
      ? { from: daysAfter(config.value.today, -2), to: config.value.today }
      : Object.fromEntries(query.value);
  return apiJson<Geometry>("/places/map", {
    method: "POST",
    cache: "no-store",
    signal,
    body: JSON.stringify({ ...coordinates, bounds }),
  });
}
async function viewport(bounds?: Bounds) {
  mapRequest?.abort();
  const controller = (mapRequest = new AbortController());
  const page = tab.value,
    version = filterVersion.value;
  mapBusy.value = true;
  mapError.value = "";
  try {
    const shapes = await fetchMap(bounds, controller.signal);
    if (
      controller.signal.aborted ||
      tab.value !== page ||
      version !== filterVersion.value
    )
      return;
    if (page === "Overview" && overview.value) overview.value.map = shapes;
    if (page === "History") {
      geometry.value = shapes;
      mapLoaded.value = true;
    }
  } catch (cause) {
    if (!controller.signal.aborted)
      mapError.value =
        cause instanceof Error
          ? cause.message
          : "Could not load this map area.";
  } finally {
    if (!controller.signal.aborted) mapBusy.value = false;
  }
}
function toggleHistoryMap() {
  historyMap.value = !historyMap.value;
  selectedPoint.value = undefined;
  if (historyMap.value && !mapLoaded.value) void viewport();
  if (!historyMap.value) {
    mapRequest?.abort();
    mapBusy.value = false;
    mapLoaded.value = false;
  }
}
async function moreTimeline() {
  const version = filterVersion.value;
  timelineBusy.value = true;
  historyError.value = "";
  try {
    const result = await apiJson<{
      items: TimelineItem[];
      next: number | null;
    }>(historyPath("/places/timeline") + "&offset=" + nextTimeline.value, {
      cache: "no-store",
    });
    if (version === filterVersion.value) {
      timeline.value.push(...result.items);
      nextTimeline.value = result.next;
    }
  } catch (cause) {
    if (version === filterVersion.value)
      historyError.value =
        cause instanceof Error ? cause.message : "Could not load the timeline.";
  } finally {
    if (version === filterVersion.value) timelineBusy.value = false;
  }
}
const canCreateZone = (point: { lat: number | null; lon: number | null }) =>
  canCreateZoneAt(point, config.value?.zones ?? []);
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
  read?.abort();
  mapRequest?.abort();
  window.removeEventListener("dacho:resume", refresh);
}
onMounted(start);
onActivated(start);
onDeactivated(stop);
onUnmounted(stop);
watch(() => locationUrl.value.searchParams.get("day"), () => { if(tab.value==="History"&&linkedDay()&&config.value){anchor.value=linkedDay()>config.value.today?config.value.today:linkedDay();preset.value="day";range();void history();} });
watch(tab, () => {
  mapRequest?.abort();
  mapBusy.value = false;
  mapError.value = "";
  mapLoaded.value = false;
  selectedPoint.value = undefined;
  historyError.value = "";
  historyFilters.value = false;
  historyMap.value = false;
  void refresh();
});
</script>

<template>
  <main class="places-page dashboard-page page-grid site-frame">
    <PageHeader title="Places" />
    <PageTabs label="Places">
      <a
        v-for="item in tabs"
        :key="item"
        :href="'/places#' + item.toLowerCase()"
        :aria-current="tab === item ? 'page' : undefined"
        >{{ item }}</a
      >
    </PageTabs>
    <div
      class="page-body dashboard-stack places-content"
      :class="{ 'places-history-content': tab === 'History' }"
    >
      <InlineNotice v-if="error" tone="error" role="alert"
        >{{ error }}
        <button type="button" @click="refresh">Retry</button></InlineNotice
      >
      <LoadingSkeleton
        v-if="loading && !error"
        layout="list"
        label="Loading Places…"
      />
      <template v-if="config">
        <template v-if="tab === 'Overview' && overview">
          <div class="dashboard-panels places-columns places-overview-layout">
            <section
              class="places-section places-panel dashboard-panel dashboard-inset places-overview-map"
            >
              <div class="places-entry places-current">
                <div class="places-spotted">
                  <AppIcon
                    class="places-place-icon"
                    :name="
                      place ? (zoneFor(place.zoneId)?.icon ?? 'pin') : 'pin'
                    "
                    :style="{
                      color: place ? zoneFor(place.zoneId)?.color : undefined,
                    }"
                    :size="24"
                  />
                  <div>
                    <h2>{{ heading }}</h2>
                    <small v-if="overview.today.current"
                      >Last seen {{ time(overview.today.current.end) }}</small
                    >
                    <small v-else-if="place"
                      >Last visit {{ stamp(place.start) }}</small
                    >
                    <small v-else-if="last"
                      >Last seen {{ stamp(last.stamp) }}</small
                    >
                    <small v-else>Waiting for a location</small>
                  </div>
                </div>
                <a
                  v-if="reporting"
                  class="places-reporting"
                  href="/places#settings"
                  aria-label="Device reporting"
                  title="Device reporting"
                  ><AppIcon name="check" :size="15"
                /></a>
                <a v-else class="places-status" href="/places#settings">{{
                  config.devices.length ? "Device status" : "Connect device"
                }}</a>
              </div>
              <PlacesMap
                :street-map="config.settings.streetMap"
                :geometry="overview.map"
                :zones="mapZones"
                :active-point="selectedPoint?.id"
                @select="selectedPoint = $event"
                @viewport="viewport"
                @reset="viewport()"
              />
              <p v-if="selectedPoint" class="places-entry">
                <span
                  >{{ stamp(selectedPoint.stamp) }} ·
                  {{ coordinate(selectedPoint) }}</span
                ><button
                  v-if="canCreateZone(selectedPoint)"
                  type="button"
                  @click="newZone(selectedPoint)"
                >
                  Create zone
                </button>
              </p>
              <InlineNotice v-if="mapError" tone="error" role="alert"
                >{{ mapError }}
                <button type="button" @click="viewport()">
                  Retry map
                </button></InlineNotice
              >
              <p v-if="!last" class="muted">
                Connect a device to start your location history.
              </p>
            </section>
            <div class="dashboard-stack places-column">
              <section
                class="places-section places-panel dashboard-panel dashboard-inset"
              >
                <div class="places-entry">
                  <h2>Today</h2>
                  <small>{{
                    displayDay(config.today, { day: "numeric", month: "long" })
                  }}</small>
                </div>
                <dl class="places-history-stats places-today-stats">
                  <div>
                    <dt>At places</dt>
                    <dd
                      :aria-label="duration(overview.today.totals.known)"
                      :title="duration(overview.today.totals.known)"
                    >
                      {{ compactDuration(overview.today.totals.known) }}
                    </dd>
                  </div>
                  <div>
                    <dt>Visits</dt>
                    <dd>{{ overview.today.periods.count }}</dd>
                  </div>
                  <div>
                    <dt>Distance</dt>
                    <dd>
                      {{
                        overview.today.mobility.observedMeters === null
                          ? "—"
                          : (
                              overview.today.mobility.observedMeters / 1000
                            ).toLocaleString(undefined, {
                              maximumFractionDigits: 2,
                            }) + " km"
                      }}
                    </dd>
                  </div>
                </dl>
                <PlacesTimeline
                  :analysis="overview.today"
                  :zones="config.zones"
                  :pending="overviewPending"
                  :show-legend="false"
                  :show-diagnostics="false"
                />
                <PlacesDistribution
                  :analysis="overview.today"
                  :zones="config.zones"
                />
              </section>
              <section
                class="places-section places-panel dashboard-panel dashboard-inset"
              >
                <div class="places-entry">
                  <h2>Recent visits</h2>
                  <a href="/places#history">History</a>
                </div>
                <ul v-if="overview.recentVisits.length" class="places-list">
                  <li
                    v-for="visit in overview.recentVisits"
                    :key="`${visit.zoneId}-${visit.start}`"
                    class="places-entry"
                  >
                    <div class="places-spotted">
                      <AppIcon
                        :name="zoneFor(visit.zoneId)?.icon ?? 'pin'"
                        :style="{ color: zoneFor(visit.zoneId)?.color }"
                        :size="19"
                      />
                      <div>
                        <strong>{{ zoneName(visit.zoneId) }}</strong
                        ><small
                          ><time
                            class="places-recent-visit-start"
                            :datetime="new Date(visit.start).toISOString()"
                            :title="stamp(visit.start)"
                            >{{ recentVisitStart(visit.start) }}</time
                          ><template v-if="visit.open">
                            · Last seen {{ time(visit.end) }}</template
                          ></small
                        >
                      </div>
                    </div>
                    <small>{{ overviewVisitDuration(visit) }}</small>
                  </li>
                </ul>
                <p v-else class="muted">No visits yet.</p>
              </section>
              <section
                class="places-section places-panel dashboard-panel dashboard-inset"
              >
                <div class="places-entry">
                  <h2>Mobility</h2>
                  <div
                    class="places-segment"
                    role="group"
                    aria-label="Mobility period"
                  >
                    <button
                      v-for="mode in ['Today', 'Week'] as const"
                      :key="mode"
                      type="button"
                      :aria-pressed="mobilityPeriod === mode"
                      @click="mobilityPeriod = mode"
                    >
                      {{ mode === "Week" ? "7 days" : mode }}
                    </button>
                  </div>
                </div>
                <PlacesMobility
                  :data="
                    mobilityPeriod === 'Today'
                      ? overview.today.mobility
                      : overview.weekly.mobility
                  "
                  compact
                />
              </section>
            </div>
          </div>
        </template>

        <template v-if="tab === 'History'">
          <section
            class="places-section places-panel dashboard-panel dashboard-inset places-history-controls"
          >
            <div class="places-date-nav">
              <button
                type="button"
                aria-label="Previous period"
                :disabled="preset === 'custom'"
                @click="moveRange(-1)"
              >
                <AppIcon name="back" :size="19" />
              </button>
              <strong aria-live="polite">{{ rangeLabel }}</strong>
              <button
                type="button"
                aria-label="Next period"
                :disabled="preset === 'custom' || !canAdvance"
                @click="moveRange(1)"
              >
                <AppIcon name="right" :size="19" />
              </button>
            </div>
            <div class="places-period" role="group" aria-label="History range">
              <button
                v-for="mode in rangeModes"
                :key="mode"
                type="button"
                :aria-pressed="preset === mode.toLowerCase()"
                @click="chooseRange(mode)"
              >
                {{ mode }}
              </button>
              <button
                type="button"
                class="places-filter"
                aria-label="History filters"
                aria-haspopup="dialog"
                :aria-expanded="historyFilters"
                @click="toggleHistoryFilters"
              >
                <AppIcon name="filter" :size="19" />
              </button>
            </div>
            <AppSheet
              ref="filterSheet"
              :open="historyFilters"
              title="History filters"
              close-text="Cancel"
              @close="historyFilters = false"
            >
              <form
                id="places-history-filters"
                class="places-form"
                @submit.prevent="applyHistoryFilters"
              >
                <div class="places-grid two">
                  <DateRangePicker
                    v-model:from="pendingFilters.from"
                    v-model:to="pendingFilters.to"
                    required
                  />
                  <label
                    >Device<select
                      v-model="pendingFilters.device"
                      aria-label="Device"
                    >
                      <option value="">All devices</option>
                      <option
                        v-for="item in config.devices"
                        :key="item.id"
                        :value="item.id"
                      >
                        {{ item.name }}
                      </option>
                    </select></label
                  >
                  <label
                    >Zone<select
                      v-model="pendingFilters.zone"
                      aria-label="Zone"
                    >
                      <option value="">All zones</option>
                      <option
                        v-for="item in config.zones"
                        :key="item.id"
                        :value="item.id"
                      >
                        {{ item.name }}
                      </option>
                    </select></label
                  >
                  <label
                    >Category<select
                      v-model="pendingFilters.category"
                      aria-label="Category"
                    >
                      <option value="">All categories</option>
                      <option v-for="item in config.categories" :key="item">
                        {{ item }}
                      </option>
                    </select></label
                  >
                </div>
                <button type="submit">Apply filters</button>
              </form>
            </AppSheet>
            <small v-if="device || zone || category"
              >Filters:
              {{
                [
                  device
                    ? (config.devices.find((item) => item.id === device)
                        ?.name ?? "Device")
                    : "",
                  zone ? zoneName(zone) : "",
                  category,
                ]
                  .filter(Boolean)
                  .join(" · ")
              }}</small
            >
            <InlineNotice v-if="historyError" tone="error" role="alert">{{
              historyError
            }}</InlineNotice>
            <dl v-if="analysis" class="places-history-stats">
              <div>
                <dt>At places</dt>
                <dd>{{ duration(analysis.totals.known) }}</dd>
              </div>
              <div>
                <dt>Est. travel</dt>
                <dd>{{ duration(analysis.mobility.travelDuration) }}</dd>
              </div>
              <div>
                <dt>Visits</dt>
                <dd>{{ analysis.periods.count }}</dd>
              </div>
            </dl>
            <PlacesTimeline
              v-if="analysis && from === to"
              :analysis="analysis"
              :zones="config.zones"
              :filtered="!!(zone || category)"
              :pending="pendingVisit"
              :show-legend="false"
              :show-diagnostics="false"
            />
          </section>
          <LoadingSkeleton
            v-if="!analysis && !historyError"
            layout="list"
            label="Loading history…"
          />
          <div
            v-if="analysis"
            class="dashboard-panels places-columns places-history-layout"
            :class="{ 'places-period-layout': from !== to }"
          >
            <section
              class="places-section places-panel dashboard-panel dashboard-inset places-history-list"
              aria-label="Timeline"
            >
              <div class="places-entry places-history-heading">
                <h2>Timeline</h2>
                <button
                  type="button"
                  class="places-row places-history-map-toggle"
                  :aria-expanded="historyMap"
                  aria-controls="places-history-map"
                  @click="toggleHistoryMap"
                >
                  <AppIcon name="pin" :size="18" />{{
                    historyMap ? "Hide map" : "Map"
                  }}
                </button>
              </div>
              <div
                v-if="historyMap"
                id="places-history-map"
                class="places-history-map"
              >
                <PlacesMap
                  v-if="mapLoaded"
                  :street-map="config.settings.streetMap"
                  :geometry="geometry"
                  :zones="mapZones"
                  :active-point="selectedPoint?.id"
                  @select="selectedPoint = $event"
                  @viewport="viewport"
                  @reset="viewport()"
                />
                <p v-if="selectedPoint" class="places-entry">
                  <span
                    >{{ stamp(selectedPoint.stamp) }} ·
                    {{ coordinate(selectedPoint) }}</span
                  ><button
                    v-if="canCreateZone(selectedPoint)"
                    type="button"
                    @click="newZone(selectedPoint)"
                  >
                    Create zone
                  </button>
                </p>
                <small v-if="mapBusy" role="status">Loading map…</small>
                <InlineNotice v-if="mapError" tone="error" role="alert"
                  >{{ mapError }}
                  <button type="button" @click="viewport()">
                    Retry map
                  </button></InlineNotice
                >
                <small v-if="mapLoaded"
                  >Dashed lines estimate connections between recorded
                  locations.</small
                >
              </div>
              <p v-if="!visibleTimeline.length" class="muted">
                No timeline in this range.
              </p>
              <ol v-else class="places-history-timeline">
                <li
                  v-for="(item, index) in visibleTimeline"
                  :key="`${item.start}-${index}`"
                >
                  <small class="places-history-time">{{
                    from === to ? time(item.start) : stamp(item.start)
                  }}</small>
                  <span
                    class="places-history-icon"
                    :style="{
                      color:
                        item.type === 'visit'
                          ? zoneFor(item.zoneId)?.color
                          : undefined,
                    }"
                  >
                    <AppIcon
                      :name="
                        item.type === 'visit'
                          ? (zoneFor(item.zoneId)?.icon ?? 'pin')
                          : item.type === 'trip' || item.type === 'movement'
                            ? 'travel'
                            : item.type === 'unclassified' ? 'pin' : 'history'
                      "
                      :size="19"
                    />
                  </span>
                  <div class="places-history-event">
                    <template v-if="item.type === 'visit'">
                      <button
                        type="button"
                        class="places-history-visit"
                        :aria-expanded="expandedVisit === visitKey(item)"
                        @click="toggleVisit(item)"
                      >
                        <span class="places-row-label">
                          <strong>{{ zoneName(item.zoneId) }}</strong>
                          <small
                            >{{ zoneFor(item.zoneId)?.category ?? "Other" }} ·
                            {{ overviewVisitDuration(item) }}</small
                          >
                          <small v-if="isPending(item)" class="places-ongoing"
                            >Last seen {{ time(item.end) }}</small
                          >
                          <small v-else-if="item.open"
                            >Last seen {{ time(item.end) }}</small
                          >
                        </span>
                        <AppIcon
                          name="right"
                          :size="16"
                          class="places-chevron"
                        />
                      </button>
                      <div
                        v-if="expandedVisit === visitKey(item)"
                        class="places-history-detail"
                      >
                        <small
                          >{{ stamp(item.start) }} –
                          {{ stamp(item.end) }}</small
                        >
                        <small
                          >{{ visitDetail(item) }} ·
                          {{
                            config.devices.find(
                              (entry) => entry.id === item.deviceId,
                            )?.name ?? "Device"
                          }}</small
                        >
                        <small v-if="isPending(item)"
                          >{{ duration(analysis.end - item.end) }} unconfirmed
                          since last update; not included in time at
                          places.</small
                        >
                      </div>
                    </template>
                    <template v-else-if="item.type === 'trip'"
                      ><strong>{{ item.commute ? "Commute" : "Travel" }}</strong
                      ><small
                        >{{ zoneName(item.from) }} → {{ zoneName(item.to) }} ·
                        {{ duration(item.end - item.start) }} estimated</small
                      ></template
                    >
                    <template v-else>
                      <details v-if="item.parts && (item.parts.length > 1 || item.reconstructedMilliseconds)" class="places-segment-details">
                        <summary>
                          <span class="places-row-label">
                            <strong>{{ locationSegmentLabel(item, !!(zone || category)) }}</strong>
                            <small>{{ segmentDuration(item.end - item.start) }}<template v-if="segmentEvidence(item)"> · {{ segmentEvidence(item) }}</template></small>
                          </span>
                          <AppIcon name="right" :size="16" class="places-chevron" />
                        </summary>
                        <div class="places-history-detail">
                          <small v-for="part in item.parts" :key="part.start">
                            {{ time(part.start) }}–{{ time(part.end) }} · {{ locationSegmentLabel(part) }} · {{ segmentDuration(part.end - part.start) }}<template v-if="part.reconstructed"> · Reconstructed</template>
                          </small>
                        </div>
                      </details>
                      <template v-else>
                        <span class="muted">{{ locationSegmentLabel(item, !!(zone || category)) }}</span>
                        <small>{{ segmentDuration(item.end - item.start) }}{{ item.sampleCount ? " · " + item.sampleCount + (item.sampleCount === 1 ? " recorded fix" : " recorded fixes") : "" }}<template v-if="segmentEvidence(item)"> · {{ segmentEvidence(item) }}</template></small>
                      </template>
                    </template>
                  </div>
                </li>
              </ol>
              <button
                v-if="nextTimeline !== null"
                type="button"
                :disabled="timelineBusy"
                @click="moreTimeline"
              >
                Load more timeline entries
              </button>
            </section>
            <div class="dashboard-stack places-column places-history-analysis">
              <PlacesHistoryAnalysis
                :analysis="analysis"
                :zones="config.zones"
                :training-available="config.trainingAvailable"
                :query="query.toString()"
              />
            </div>
          </div>
        </template>
        <PlacesZones
          v-if="tab === 'Zones'"
          :config="config"
          :seed="seed"
          @clear-seed="seed = null"
          @refresh="refresh"
        />
        <template v-if="tab === 'Settings'">
          <PlacesSettings :config="config" @refresh="refresh">
            <PlacesDiagnostics
              :config="config"
              :initial-from="from"
              :initial-to="to"
              :initial-device="device"
              :initial-zone="zone"
              :initial-category="category"
              @create-zone="newZone"
            />
          </PlacesSettings>
        </template>
      </template>
    </div>
  </main>
</template>
