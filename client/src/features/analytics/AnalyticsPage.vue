<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { locationUrl, navigate } from "../../shared/navigation";
import DatePicker from "../../shared/DatePicker.vue";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import MetricEditor from "./MetricEditor.vue";
import AnalyticsChart from "./AnalyticsChart.vue";
import {
  dateAt,
  format,
  percent,
  payload,
  matrixCell,
  storageKey,
  readSaved,
  type Draft,
  type Mode,
  type Metric,
  type Saved,
  type QueryResult,
  type CorrelationResult,
  type DiscoveryResult,
  type Insight,
  type Cell,
} from "./model";
import "./analytics.css";
const tabs = [
  { id: "overview", label: "Overview" },
  { id: "query", label: "Time series" },
  { id: "correlate", label: "Correlation" },
  { id: "discover", label: "Discover" },
  { id: "saved", label: "Saved" },
] as const;
type View = (typeof tabs)[number]["id"];
const href = (id: View) => "/more?view=analytics#" + id;
const view = computed<View>(
  () =>
    tabs.find((t) => "#" + t.id === locationUrl.value.hash)?.id ?? "overview",
);
const draft = ref<Draft>({
  mode: "query",
  start: dateAt(-60),
  end: dateAt(-1),
  grain: "day",
  x: { metric: "" },
  y: { metric: "" },
  second: false,
  groupBy: "",
  discoveryMetrics: [],
  exerciseVariantId: "",
});
const metrics = ref<Metric[]>([]),
  saved = ref<Saved[]>([]),
  name = ref(""),
  selectedSaved = ref(""),
  metricSearch = ref("");
const loading = ref(true),
  busy = ref(false),
  error = ref(""),
  saveError = ref(""),
  offset = ref(0);
const query = ref<QueryResult>(),
  correlation = ref<CorrelationResult>(),
  discovery = ref<DiscoveryResult>();
const applied = ref<Draft>(),
  selectedCell = ref<Cell>();
const exercises = ref<{ value: string | number; label: string }[]>([]);
const catalogSearch = computed(() =>
  metrics.value.filter(
    (m) =>
      !metricSearch.value ||
      [m.label, m.id, m.source]
        .join(" ")
        .toLowerCase()
        .includes(metricSearch.value.toLowerCase()),
  ),
);
const availableDiscovery = computed(() =>
  catalogSearch.value.filter(
    (m) =>
      m.nativeGrain === "day" &&
      !m.filters.some((f) => f !== "category") &&
      m.id !== "goals.recorded_completions",
  ),
);
const byId = (id: string) =>
  metrics.value.find((m) => m.id === id)?.label ?? id;
const results = computed(
  () => query.value || correlation.value || discovery.value,
);
const resultMetrics = computed(
  () => query.value?.metrics ?? correlation.value?.metrics ?? [],
);
const page = computed(() => query.value ?? correlation.value?.pairs);
const dirty = computed(
  () =>
    !!applied.value &&
    JSON.stringify(draft.value) !== JSON.stringify(applied.value),
);
let active: AbortController | undefined,
  serial = 0;
function reset() {
  active?.abort();
  serial++;
  busy.value = false;
  query.value = undefined;
  correlation.value = undefined;
  discovery.value = undefined;
  applied.value = undefined;
  selectedCell.value = undefined;
  offset.value = 0;
}
async function load() {
  loading.value = true;
  error.value = "";
  try {
    await loadAccess();
    if (!appUser.value) throw new Error("Sign in to use Analytics.");
    const r = await apiJson<{ metrics: Metric[] }>("/analytics/catalog", {
      cache: "no-store",
    });
    metrics.value = r.metrics;
    draft.value.x = {
      metric: r.metrics[0]?.id ?? "",
      aggregation: r.metrics[0]?.defaultAggregation,
    };
    const second =
      r.metrics.find((m) => m.source !== r.metrics[0]?.source) ??
      r.metrics[1] ??
      r.metrics[0];
    draft.value.y = {
      metric: second?.id ?? "",
      aggregation: second?.defaultAggregation,
    };
    saved.value = readSaved(localStorage, appUser.value.id);
    if (r.metrics.some((m) => m.id === "training.estimated_1rm")) {
      try {
        const data = await apiJson<{
          options: Record<string, { value: string | number; label: string }[]>;
        }>("/analytics/options?metric=training.estimated_1rm", {
          cache: "no-store",
        });
        exercises.value = data.options.exerciseVariantId ?? [];
      } catch {}
    }
  } catch (e) {
    error.value = errorMessage(e, "Analytics unavailable.");
  } finally {
    loading.value = false;
  }
}
function switchMode(mode: Mode) {
  if (draft.value.mode === mode) return;
  reset();
  draft.value.mode = mode;
  error.value = "";
}
function go(mode: Mode) {
  switchMode(mode);
  navigate(href(mode));
}
watch(
  view,
  (value) => {
    if (value === "query" || value === "correlate" || value === "discover")
      switchMode(value);
  },
  { immediate: true },
);
const quickAnalyses = computed(() =>
  [
    {
      label: "Calorie intake and weight",
      description: "Compare daily energy intake with weight.",
      x: "nutrition.calories",
      y: "body.weight",
    },
    {
      label: "Training frequency",
      description: "See recorded training sessions over time.",
      x: "training.sessions",
    },
    {
      label: "Digital activity",
      description: "Follow unique active computer time.",
      x: "digital.active_minutes",
    },
    {
      label: "Movement and travel",
      description: "Compare daily steps and travel time.",
      x: "movement.steps",
      y: "places.travel_minutes",
    },
  ].filter((item) =>
    [item.x, item.y]
      .filter(Boolean)
      .every((id) =>
        metrics.value.some(
          (m) => m.id === id && m.nativeGrain === "day" && !m.filters.length,
        ),
      ),
  ),
);
function runQuick(item: { x: string; y?: string }) {
  const mode: Mode = item.y ? "correlate" : "query";
  go(mode);
  draft.value = {
    ...draft.value,
    mode,
    grain: "day",
    groupBy: "",
    second: !!item.y,
    x: {
      metric: item.x,
      aggregation: metrics.value.find((m) => m.id === item.x)
        ?.defaultAggregation,
    },
    y: {
      metric: item.y ?? "",
      aggregation: metrics.value.find((m) => m.id === item.y)
        ?.defaultAggregation,
    },
  };
  void run();
}
function runDiscovery() {
  go("discover");
  draft.value.discoveryMetrics = [];
  draft.value.exerciseVariantId = "";
  setPeriod(60);
  void run();
}
function setPeriod(days: number) {
  draft.value.start = dateAt(-days);
  draft.value.end = dateAt(-1);
}
function toggleMetric(id: string) {
  const selected = draft.value.discoveryMetrics;
  if (selected.includes(id))
    draft.value.discoveryMetrics = selected.filter((m) => m !== id);
  else if (selected.length < 12)
    draft.value.discoveryMetrics = [...selected, id];
}
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}
async function run(next = 0, fromApplied = false) {
  const snapshot = clone(
    fromApplied && applied.value ? applied.value : draft.value,
  );
  const id = ++serial;
  active?.abort();
  active = new AbortController();
  busy.value = true;
  error.value = "";
  if (!fromApplied) {
    query.value = undefined;
    correlation.value = undefined;
    discovery.value = undefined;
    selectedCell.value = undefined;
    applied.value = undefined;
  }
  try {
    const options = {
      method: "POST",
      body: JSON.stringify(payload(snapshot, next)),
      signal: active.signal,
      cache: "no-store" as const,
    };
    const path = "/analytics/" + snapshot.mode;
    if (snapshot.mode === "query") {
      const result = await apiJson<QueryResult>(path, options);
      if (id !== serial) return;
      query.value = result;
    } else if (snapshot.mode === "correlate") {
      const result = await apiJson<CorrelationResult>(path, options);
      if (id !== serial) return;
      correlation.value = result;
    } else {
      const result = await apiJson<DiscoveryResult>(path, options);
      if (id !== serial) return;
      discovery.value = result;
    }
    applied.value = snapshot;
    offset.value = next;
  } catch (e) {
    if (id === serial) error.value = errorMessage(e, "Analysis failed.");
  } finally {
    if (id === serial) busy.value = false;
  }
}
function openInsight(item: Insight) {
  const range = discovery.value;
  const x = clone(item.x),
    y = clone(item.y);
  go("correlate");
  draft.value = {
    ...draft.value,
    x,
    y,
    grain: item.grain,
    start: item.start ?? range!.start,
    end: item.end ?? range!.end,
    second: true,
    groupBy: "",
  };
  void run();
}
function openCell(cell: Cell) {
  const range = discovery.value;
  if (
    !range ||
    cell.status === "structurally_related" ||
    cell.status === "timezone_mismatch" ||
    cell.status === "source_unavailable"
  )
    return;
  go("correlate");
  draft.value = {
    ...draft.value,
    x: { metric: cell.x },
    y: { metric: cell.y },
    grain: "day",
    start: range.start,
    end: range.end,
    second: true,
    groupBy: "",
  };
  void run();
}
function save() {
  saveError.value = "";
  if (!appUser.value || !name.value.trim()) return;
  try {
    const item: Saved = {
      id: crypto.randomUUID(),
      name: name.value.trim().slice(0, 80),
      draft: clone(draft.value),
    };
    const list = [item, ...saved.value].slice(0, 20);
    localStorage.setItem(storageKey(appUser.value.id), JSON.stringify(list));
    saved.value = list;
    selectedSaved.value = item.id;
    name.value = "";
  } catch {
    saveError.value = "Could not save this query in the browser.";
  }
}
function restore() {
  const item = saved.value.find((s) => s.id === selectedSaved.value);
  if (!item) return;
  reset();
  draft.value = clone(item.draft);
  navigate(href(item.draft.mode));
  void run();
}
function remove() {
  if (!appUser.value) return;
  try {
    const list = saved.value.filter((s) => s.id !== selectedSaved.value);
    localStorage.setItem(storageKey(appUser.value.id), JSON.stringify(list));
    saved.value = list;
    selectedSaved.value = "";
  } catch {
    saveError.value = "Could not remove the saved query.";
  }
}
function clearPrivate() {
  reset();
  metrics.value = [];
  saved.value = [];
  exercises.value = [];
}
onMounted(() => {
  void load();
  window.addEventListener("dacho:clear-records", clearPrivate);
});
onBeforeUnmount(() => {
  active?.abort();
  serial++;
  window.removeEventListener("dacho:clear-records", clearPrivate);
});
watch(
  () => appUser.value?.id,
  (id, prior) => {
    if (prior && id !== prior) clearPrivate();
  },
);
function status(value: string) {
  return value.replaceAll("_", " ");
}
const canRun = computed(() =>
  draft.value.mode === "discover"
    ? draft.value.discoveryMetrics.length !== 1
    : !!draft.value.x.metric &&
      ((draft.value.mode === "query" && !draft.value.second) ||
        !!draft.value.y.metric),
);
</script>
<template>
  <main class="dashboard-page page-grid site-frame analytics-page">
    <PageHeader title="Analytics" />
    <PageTabs label="Analytics"
      ><a
        v-for="tab in tabs"
        :key="tab.id"
        :href="href(tab.id)"
        :aria-current="view === tab.id ? 'page' : undefined"
        >{{ tab.label }}</a
      ></PageTabs
    >
    <div class="page-body dashboard-stack">
      <p v-if="loading" role="status">Loading metrics…</p>
      <p v-if="error" class="analytics-error" role="alert">
        {{ error }}
        <button v-if="!metrics.length" type="button" @click="load">
          Retry
        </button>
      </p>
      <template v-if="!loading && metrics.length">
        <template v-if="view === 'overview'">
          <section
            class="dashboard-panel dashboard-inset analytics-overview-section"
          >
            <h2>Discover insights</h2>
            <p class="muted">
              Explore associations across your available data. Results depend on
              recorded coverage and do not establish causation.
            </p>
            <button
              type="button"
              class="analytics-primary"
              @click="runDiscovery"
            >
              Discover insights
            </button>
          </section>
          <section
            v-if="quickAnalyses.length"
            class="dashboard-panel dashboard-inset analytics-overview-section"
          >
            <h2>Quick analyses</h2>
            <button
              v-for="item in quickAnalyses"
              :key="item.x"
              type="button"
              class="analytics-quick-row"
              @click="runQuick(item)"
            >
              <span
                ><strong>{{ item.label }}</strong
                ><small class="muted">{{ item.description }}</small></span
              ><span aria-hidden="true">›</span>
            </button>
          </section>
          <section
            class="dashboard-panel dashboard-inset analytics-overview-section"
          >
            <div class="analytics-panel-heading">
              <h2>Saved queries</h2>
              <a :href="href('saved')">Manage</a>
            </div>
            <p v-if="!saved.length" class="muted">
              Save an analysis to run it again later.
            </p>
            <button
              v-for="item in saved"
              :key="item.id"
              class="analytics-quick-row"
              type="button"
              @click="
                selectedSaved = item.id;
                restore();
              "
            >
              {{ item.name }} <span aria-hidden="true">›</span>
            </button>
            <a :href="href('query')">Build a custom analysis</a>
          </section>
        </template>
        <template v-else>
          <details
            v-if="view !== 'saved'"
            :open="!results"
            class="dashboard-panel dashboard-inset analytics-builder"
            aria-label="Analysis settings"
          >
            <summary>
              {{ results ? "Edit analysis" : "Analysis settings" }}
            </summary>
            <div class="analytics-fields">
              <div class="analytics-dates">
                <label
                  >From
                  <DatePicker
                    v-model="draft.start"
                    label="Start date"
                    :max="draft.end"
                /></label>
                <label
                  >To
                  <DatePicker
                    v-model="draft.end"
                    label="End date"
                    :min="draft.start"
                    :max="draft.mode === 'discover' ? dateAt(-1) : dateAt()"
                /></label>
                <div class="analytics-presets">
                  <button
                    v-for="days in [30, 60, 90]"
                    :key="days"
                    type="button"
                    @click="setPeriod(days)"
                  >
                    {{ days }} days
                  </button>
                </div>
              </div>
              <template v-if="draft.mode !== 'discover'">
                <div class="analytics-two">
                  <label
                    >One value per
                    <select
                      v-model="draft.grain"
                      aria-label="One value per"
                      @change="draft.groupBy = ''"
                    >
                      <option value="day">Day</option>
                      <option value="week">Week</option>
                      <option value="month">Month</option>
                      <option value="training_session">Training session</option>
                    </select>
                  </label>
                  <label v-if="draft.mode === 'query' && draft.grain === 'day'"
                    >Group by
                    <select v-model="draft.groupBy">
                      <option value="">Calendar date</option>
                      <option value="weekday">Weekday</option>
                    </select>
                  </label>
                </div>
                <div class="analytics-editor-grid">
                  <MetricEditor
                    v-model="draft.x"
                    :metrics="metrics"
                    label="First metric"
                  />
                  <MetricEditor
                    v-if="draft.mode === 'correlate' || draft.second"
                    v-model="draft.y"
                    :metrics="metrics"
                    label="Second metric"
                  />
                </div>
                <label v-if="draft.mode === 'query'" class="analytics-check"
                  ><input v-model="draft.second" type="checkbox" /> Compare a
                  second metric</label
                >
                <p v-if="draft.grain === 'training_session'" class="muted">
                  For training sessions, set a rolling window or a shift for
                  daily metrics. Journal ratings are taken from entries linked
                  to the workout.
                </p>
              </template>
              <template v-else>
                <p class="muted">
                  Searches up to 12 daily metrics over 30–90 days. Choose
                  metrics yourself to search only those.
                </p>
                <details class="analytics-discovery-picker">
                  <summary>
                    {{
                      draft.discoveryMetrics.length
                        ? draft.discoveryMetrics.length + " selected"
                        : "Automatic metric selection"
                    }}
                  </summary>
                  <input
                    v-model="metricSearch"
                    type="search"
                    placeholder="Find metrics"
                    aria-label="Find discovery metrics"
                  />
                  <div class="analytics-check-list">
                    <label
                      v-for="m in availableDiscovery"
                      :key="m.id"
                      class="analytics-check"
                      ><input
                        type="checkbox"
                        :checked="draft.discoveryMetrics.includes(m.id)"
                        :disabled="
                          draft.discoveryMetrics.length >= 12 &&
                          !draft.discoveryMetrics.includes(m.id)
                        "
                        @change="toggleMetric(m.id)"
                      />{{ m.label }}
                      <small class="muted">{{ m.source }}</small></label
                    >
                  </div>
                </details>
                <label v-if="exercises.length"
                  >Exercise to compare with workouts (optional)
                  <select v-model="draft.exerciseVariantId">
                    <option value="">None</option>
                    <option
                      v-for="e in exercises"
                      :key="e.value"
                      :value="String(e.value)"
                    >
                      {{ e.label }}
                    </option>
                  </select>
                </label>
              </template>
              <div class="analytics-actions">
                <button
                  type="button"
                  class="analytics-primary"
                  :disabled="busy || !canRun"
                  @click="run()"
                >
                  {{
                    busy
                      ? "Analyzing…"
                      : draft.mode === "discover"
                        ? "Discover insights"
                        : "Run analysis"
                  }}</button><span v-if="dirty" class="muted"
                  >Settings changed — run again to update.</span
                ><span
                  v-if="
                    draft.mode === 'discover' &&
                    draft.discoveryMetrics.length === 1
                  "
                  class="muted"
                  >Select at least two metrics, or use automatic
                  selection.</span
                >
              </div>
            </div>
          </details>
          <section
            v-if="results && view !== 'saved'"
            class="dashboard-panel dashboard-inset analytics-result"
            aria-label="Analysis results"
          >
            <div class="analytics-panel-heading">
              <h2>Results</h2>
              <span class="muted">{{ results.start }} – {{ results.end }}</span>
            </div>
            <p v-if="query || correlation" class="muted">
              One value per
              {{ (query ?? correlation)?.grain.replaceAll("_", " ") }} ·
              {{ (query ?? correlation)?.timezone }}
            </p>
            <template v-if="query">
              <AnalyticsChart
                v-for="(m, i) in query.metrics"
                :key="i"
                :title="m.definition.label"
                :unit="m.unit"
                :values="query.items.map((row) => row.points[i].value)"
                :dates="
                  query.items.map((row) =>
                    query!.groupBy === 'weekday'
                      ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][
                          Number(row.key) - 1
                        ]
                      : row.day,
                  )
                "
              />
              <details open>
                <summary>Observations · {{ query.total }}</summary>
                <div class="analytics-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Observation</th>
                        <th v-for="(m, i) in query.metrics" :key="i">
                          {{ m.definition.label }} ({{ m.unit }})
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="row in query.items" :key="row.key">
                        <td>
                          {{
                            query.groupBy === "weekday"
                              ? [
                                  "Mon",
                                  "Tue",
                                  "Wed",
                                  "Thu",
                                  "Fri",
                                  "Sat",
                                  "Sun",
                                ][Number(row.key) - 1]
                              : row.day
                          }}<small
                            v-if="query.grain === 'training_session'"
                            class="muted"
                          >
                            · {{ row.key }}</small
                          >
                        </td>
                        <td v-for="(point, i) in row.points" :key="i">
                          {{ format(point.value)
                          }}<small class="muted">
                            · {{ point.observed }}/{{ point.expected }}</small
                          >
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </details>
            </template>
            <template v-if="correlation">
              <div class="analytics-kpis">
                <div v-for="(s, key) in correlation.statistics" :key="key">
                  <span>{{ key }}</span><strong>{{
                    format(s.coefficient, 3)
                  }}</strong
                  ><small v-if="s.reason">{{ status(s.reason) }}</small>
                </div>
                <div>
                  <span>Paired samples</span
                  ><strong
                    >{{ correlation.pairedSamples }} /
                    {{ correlation.eligibleSamples }}</strong
                  ><small>{{ correlation.excludedSamples }} excluded</small>
                </div>
              </div>
              <AnalyticsChart
                title="Paired observations"
                :pairs="correlation.pairs?.items ?? []"
                :x-label="
                  correlation.metrics[0].definition.label +
                  ' (' +
                  correlation.metrics[0].unit +
                  ')'
                "
                :y-label="
                  correlation.metrics[1].definition.label +
                  ' (' +
                  correlation.metrics[1].unit +
                  ')'
                "
              />
              <details open>
                <summary>
                  Sample details · {{ correlation.pairedSamples }}
                </summary>
                <div class="analytics-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>{{ correlation.metrics[0].definition.label }}</th>
                        <th>{{ correlation.metrics[1].definition.label }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="p in correlation.pairs?.items ?? []"
                        :key="p.key"
                      >
                        <td>{{ p.day }}</td>
                        <td>{{ format(p.x) }}</td>
                        <td>{{ format(p.y) }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </details>
              <p
                v-for="warning in correlation.warnings"
                :key="warning"
                class="muted"
              >
                {{ warning }}
              </p>
            </template>
            <div v-if="page" class="analytics-actions analytics-pagination">
              <button
                type="button"
                :disabled="offset === 0 || busy"
                @click="run(Math.max(0, offset - 50), true)"
              >
                Previous</button
              ><span
                >{{ page.total ? offset + 1 : 0 }}–{{
                  offset + page.items.length
                }}
                of {{ page.total }}</span
              ><button
                type="button"
                :disabled="page.nextOffset === null || busy"
                @click="run(page.nextOffset!, true)"
              >
                Next
              </button>
            </div>
            <details v-if="resultMetrics.length">
              <summary>Coverage and definitions</summary>
              <div
                v-for="(m, i) in resultMetrics"
                :key="i"
                class="analytics-provenance"
              >
                <strong>{{ m.definition.label }} · {{ m.unit }}</strong>
                <p>{{ m.definition.description }}</p>
                <dl>
                  <dt>Metric version</dt>
                  <dd>{{ m.definition.version }}</dd>
                  <dt>Source range</dt>
                  <dd>{{ m.sourceRange.start }} – {{ m.sourceRange.end }}</dd>
                  <dt>Latest observation</dt>
                  <dd>{{ m.lastObservationDay ?? "None" }}</dd>
                  <dt>Usable anchors</dt>
                  <dd>
                    {{ m.coverage.observedAnchors }} /
                    {{ m.coverage.eligibleAnchors }}
                  </dd>
                  <dt>Source samples</dt>
                  <dd>
                    {{ m.coverage.observedSourceSamples }} /
                    {{ m.coverage.expectedSourceSamples }}
                  </dd>
                  <dt>Incomplete</dt>
                  <dd>{{ m.coverage.incompleteSourceSamples }}</dd>
                  <dt>Unknown completeness</dt>
                  <dd>{{ m.coverage.unknownCompletenessSamples }}</dd>
                </dl>
                <p v-for="warning in m.warnings" :key="warning" class="muted">
                  {{ warning }}
                </p>
              </div>
            </details>
            <template v-if="discovery">
              <div class="analytics-kpis">
                <div>
                  <span>Tested daily pairs</span
                  ><strong
                    >{{ discovery.family.dailyTested }} /
                    {{ discovery.family.possiblePairs }}</strong
                  >
                </div>
                <div>
                  <span>Curated tested</span
                  ><strong>{{ discovery.family.curatedTested }}</strong>
                </div>
                <div>
                  <span>Ranked candidates</span
                  ><strong>{{ discovery.family.rankedCandidates }}</strong>
                </div>
              </div>
              <p class="muted">
                Policy v{{ discovery.policy.version }} · at least
                {{ discovery.policy.minPairs }} pairs and
                {{ percent(discovery.policy.minCoverage) }} coverage, temporal
                stability and trend checks.
              </p>
              <h3>Candidate insights</h3>
              <p v-if="!discovery.insights.length" class="muted">
                No candidates passed the discovery checks. Try a longer period
                or inspect the matrix.
              </p>
              <article
                v-for="item in discovery.insights"
                :key="item.id"
                class="analytics-insight"
              >
                <div class="analytics-panel-heading">
                  <strong>{{ item.label }}</strong><span class="muted">{{
                    item.kind
                  }}</span>
                </div>
                <p>
                  ρ {{ format(item.spearman, 3) }} · {{ item.pairedSamples }} /
                  {{ item.eligibleSamples }} pairs ·
                  {{ percent(item.coverage) }} coverage
                </p>
                <p class="muted">
                  Early / late ρ:
                  {{ format(item.temporal.early.spearman, 2) }} /
                  {{ format(item.temporal.late.spearman, 2) }} ·
                  First-difference r:
                  {{ format(item.firstDifferences.pearson, 2) }}
                </p>
                <p v-if="item.reasons.length" class="muted">
                  Not ranked: {{ item.reasons.map(status).join(", ") }}
                </p>
                <button type="button" @click="openInsight(item)">
                  Inspect correlation
                </button>
              </article>
              <h3>Correlation matrix</h3>
              <div class="analytics-table-scroll analytics-matrix">
                <table>
                  <thead>
                    <tr>
                      <th>Spearman ρ</th>
                      <th
                        v-for="m in discovery.metrics"
                        :key="m.id"
                        :title="m.id"
                      >
                        {{ m.label }}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="a in discovery.metrics" :key="a.id">
                      <th>{{ a.label }}</th>
                      <td v-for="b in discovery.metrics" :key="b.id">
                        <span v-if="a.id === b.id" class="muted">—</span>
                        <button
                          v-else-if="matrixCell(discovery.matrix, a.id, b.id)"
                          type="button"
                          :class="[
                            'analytics-cell',
                            matrixCell(discovery.matrix, a.id, b.id)?.status ===
                            'candidate'
                              ? 'is-candidate'
                              : '',
                          ]"
                          :aria-label="a.label + ' and ' + b.label"
                          @click="
                            selectedCell = matrixCell(
                              discovery.matrix,
                              a.id,
                              b.id,
                            )
                          "
                        >
                          {{
                            format(
                              matrixCell(discovery.matrix, a.id, b.id)
                                ?.spearman,
                              2,
                            )
                          }}
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-if="selectedCell" class="analytics-provenance">
                <strong
                  >{{ byId(selectedCell.x) }} /
                  {{ byId(selectedCell.y) }}</strong
                >
                <p>
                  ρ {{ format(selectedCell.spearman, 3) }} · r
                  {{ format(selectedCell.pearson, 3) }} ·
                  {{ selectedCell.pairedSamples }} pairs ·
                  {{ percent(selectedCell.coverage) }} coverage ·
                  {{ status(selectedCell.status) }}
                </p>
                <button
                  type="button"
                  :disabled="
                    [
                      'source_unavailable',
                      'structurally_related',
                      'timezone_mismatch',
                    ].includes(selectedCell.status)
                  "
                  @click="openCell(selectedCell)"
                >
                  Inspect pairs
                </button>
              </div>
              <details>
                <summary>Source coverage and failures</summary>
                <p v-for="m in discovery.metrics" :key="m.id">
                  {{ m.label }} · {{ m.observedDays ?? 0 }} observed days · v{{
                    m.version
                  }}
                  · {{ m.timezone ?? "Unavailable" }}
                </p>
                <p v-for="f in discovery.failures" :key="f.id">
                  {{ f.id }}: {{ f.reason }}
                </p>
              </details>
              <p v-for="w in discovery.warnings" :key="w" class="muted">
                {{ w }}
              </p>
            </template>
          </section>
          <details
            :open="view === 'saved'"
            class="dashboard-panel dashboard-inset analytics-saved"
          >
            <summary>
              Saved queries
              <span class="muted">{{ saved.length }} · This browser</span>
            </summary>
            <div class="analytics-fields">
              <div class="analytics-actions">
                <input
                  v-model="name"
                  maxlength="80"
                  placeholder="Query name"
                  aria-label="Query name"
                /><button type="button" :disabled="!name.trim()" @click="save">
                  Save query
                </button>
              </div>
              <div v-if="saved.length" class="analytics-actions">
                <select v-model="selectedSaved" aria-label="Saved query">
                  <option value="">Choose saved query</option>
                  <option v-for="s in saved" :key="s.id" :value="s.id">
                    {{ s.name }}
                  </option></select
                ><button
                  type="button"
                  :disabled="!selectedSaved"
                  @click="restore"
                >
                  Load</button
                ><button
                  type="button"
                  :disabled="!selectedSaved"
                  @click="remove"
                >
                  Remove
                </button>
              </div>
              <p v-if="saveError" role="alert">{{ saveError }}</p>
              <p class="muted">
                Only query definitions are saved. Results are recomputed from
                current records.
              </p>
            </div>
          </details>
        </template>
      </template>
      <p v-else-if="!loading && !error" class="muted">
        No analytics modules are available.
      </p>
    </div>
  </main>
</template>

<style scoped>
.analytics-page details > summary {
  padding-block: 10px;
  margin-block: -10px;
}
.analytics-overview-section {
  display: grid;
  gap: 12px;
}
.analytics-overview-section > .analytics-quick-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}
.analytics-overview-section > button.analytics-primary {
  justify-self: start;
}
.analytics-page button.analytics-quick-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-align: left;
  width: 100%;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  padding: 12px 0;
  gap: 12px;
}
.analytics-quick-row > span:first-child {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.analytics-builder:not([open]),
.analytics-saved:not([open]) {
  display: block;
}
</style>
