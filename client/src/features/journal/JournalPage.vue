<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import { locationUrl } from "../../shared/navigation";
import DatePicker from "../../shared/DatePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { apiJson } from "../../shared/api";
import { appGrants, appUser, loadAccess } from "../../shared/mobile/access";
import {
  kinds,
  names,
  today,
  timezone,
  type Kind,
  type Reference,
  type Metric,
  type Entry,
  type Rule,
  type Prompt,
  type Default,
} from "./model";
import JournalSettings from "./JournalSettings.vue";

const p = new URLSearchParams(location.search);
const allowed = computed(
  () => appUser.value?.role === "admin" || appGrants.value?.journal === true,
);
const tab = computed(() => locationUrl.value.hash === "#settings" ? "settings" : "entries");
const filtersOpen = ref(false);
const filterSheet = ref<InstanceType<typeof AppSheet>>();
const entries = ref<Entry[]>([]),
  metrics = ref<Metric[]>([]),
  defaults = ref<Default[]>([]),
  rules = ref<Rule[]>([]),
  prompts = ref<Prompt[]>([]);
const next = ref<number | null>(null),
  loading = ref(true),
  busy = ref(false),
  error = ref("");
const search = ref(""),
  filterKind = ref<Kind | "">(""),
  filterTarget = ref(""),
  filterMetric = ref(""),
  start = ref(""),
  end = ref("");
const hasFilters = computed(() => !!(search.value || filterKind.value || filterTarget.value || filterMetric.value || start.value || end.value));
const draft = ref<{
  id?: string;
  revision?: string;
  title: string;
  body: string;
  effectiveDay: string;
  effectiveAt: string | null;
  timezone: string;
  references: Reference[];
  values: Record<string, string>;
  promptId?: string;
}>();
const initialKind = p.get("kind") as Kind | null,
  initialTarget = p.get("target") || "";
let serial = 0;
const workouts = ref<{ id: string; label: string }[]>([]);
const activeMetrics = computed(() => metrics.value.filter((m) => !m.archived));
const removedMetrics = ref(new Set<string>());
const suggested = computed(() => {
  const d = draft.value;
  if (!d) return [];
  const contexts = d.references.length
    ? d.references.map((r) => r.kind)
    : ["standalone"];
  const ids = new Set(
    defaults.value
      .filter((x) => contexts.includes(x.kind))
      .map((x) => x.metricId),
  );
  return activeMetrics.value.filter(
    (m) => ids.has(m.id) && !(m.id in d.values),
  );
});
function blank() {
  return {
    title: "",
    body: "",
    effectiveDay: today(),
    effectiveAt: null as string | null,
    timezone: timezone(),
    references: [] as Reference[],
    values: {} as Record<string, string>,
  };
}
function includeDefaults() {
  const d = draft.value;
  if (!d) return;
  const contexts = d.references.length
    ? d.references.map((r) => r.kind)
    : ["standalone"];
  for (const item of defaults.value)
    if (
      item.mode === "automatic" &&
      contexts.includes(item.kind) &&
      activeMetrics.value.some((m) => m.id === item.metricId) &&
      !(item.metricId in d.values) &&
      !removedMetrics.value.has(item.metricId)
    )
      d.values[item.metricId] = "";
}
function newEntry() {
  removedMetrics.value.clear();
  draft.value = blank();
  if (filterKind.value && filterTarget.value)
    draft.value.references.push({
      kind: filterKind.value,
      target: filterTarget.value,
      timezone: timezone(),
    });
  includeDefaults();
}
function edit(entry: Entry) {
  removedMetrics.value.clear();
  draft.value = {
    id: entry.id,
    revision: entry.revision,
    title: entry.title,
    body: entry.body,
    effectiveDay: entry.effectiveDay,
    effectiveAt: entry.effectiveAt,
    timezone: entry.timezone,
    references: entry.references.map(({ kind, target, timezone }) => ({
      kind,
      target,
      timezone,
    })),
    values: Object.fromEntries(
      entry.values.map((v) => [v.metricId, String(v.value)]),
    ),
  };
}
function reflect(prompt: Prompt) {
  removedMetrics.value.clear();
  draft.value = {
    ...blank(),
    effectiveDay: prompt.subjectDay,
    timezone: prompt.timezone,
    promptId: prompt.id,
    references: [
      { kind: prompt.kind, target: prompt.target, timezone: prompt.timezone },
    ],
  };
  for (const id of prompt.metricIds)
    if (activeMetrics.value.some((m) => m.id === id))
      draft.value.values[id] = "";
  includeDefaults();
}
async function loadList(append = false) {
  const token = ++serial,
    params = new URLSearchParams({
      limit: "15",
      offset: String(append ? (next.value ?? 0) : 0),
    });
  for (const [key, value] of Object.entries({
    query: search.value,
    kind: filterKind.value,
    target: filterTarget.value,
    metricId: filterMetric.value,
    start: start.value,
    end: end.value,
  }))
    if (value) params.set(key, value);
  try {
    const r = await apiJson<{ items: Entry[]; nextOffset: number | null }>(
      "/journal/entries?" + params,
      { cache: "no-store" },
    );
    if (token === serial) {
      entries.value = append ? [...entries.value, ...r.items] : r.items;
      next.value = r.nextOffset;
    }
  } catch (e) {
    if (token === serial)
      error.value = e instanceof Error ? e.message : "Could not load Journal.";
  }
}
async function loadSettings() {
  const [m, r, q] = await Promise.all([
    apiJson<{ metrics: Metric[]; defaults: Default[] }>("/journal/metrics", {
      cache: "no-store",
    }),
    apiJson<{ rules: Rule[] }>("/journal/rules", { cache: "no-store" }),
    apiJson<{ prompts: Prompt[] }>("/journal/prompts", { cache: "no-store" }),
  ]);
  metrics.value = m.metrics;
  defaults.value = m.defaults;
  rules.value = r.rules;
  prompts.value = q.prompts;
}
async function load() {
  loading.value = true;
  error.value = "";
  try {
    await loadAccess();
    if (!allowed.value) return;
    await Promise.all([loadSettings(), loadList()]);
    if (appUser.value?.role === "admin" || appGrants.value?.boostcamp) {
      try {
        workouts.value = (
          await apiJson<{ workouts: { id: string; label: string }[] }>(
            "/journal/reference-options",
            { cache: "no-store" },
          )
        ).workouts;
      } catch {
        /* The contextual deep link remains usable. */
      }
    }
    const prompt = prompts.value.find((x) => x.id === p.get("prompt"));
    if (prompt && prompt.reference.available) reflect(prompt);
    else if (p.get("entry"))
      edit(
        await apiJson<Entry>(
          "/journal/entries/" + encodeURIComponent(p.get("entry")!),
        ),
      );
    else if (p.get("prompt")) {
      error.value = "This reminder is no longer available.";
    } else if (initialKind && initialTarget) {
      newEntry();
      if (p.get("day")) draft.value!.effectiveDay = p.get("day")!;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not load Journal.";
  } finally {
    loading.value = false;
  }
}
if (initialKind && kinds.includes(initialKind) && initialTarget) {
  filterKind.value = initialKind;
  filterTarget.value = initialTarget;
}
function addRef() {
  if (draft.value && draft.value.references.length < 12)
    draft.value.references.push({
      kind: "calendar_day",
      target: draft.value.effectiveDay,
      timezone: draft.value.timezone,
    });
}
function addMetric(id: string) {
  if (draft.value && id && !(id in draft.value.values)) {
    removedMetrics.value.delete(id);
    draft.value.values[id] = "";
  }
}
function removeMetric(id: string) {
  if (draft.value) {
    removedMetrics.value.add(id);
    delete draft.value.values[id];
  }
}
function metric(id: string) {
  return metrics.value.find((m) => m.id === id);
}
function setDay(day: string) {
  if (draft.value && day) {
    draft.value.effectiveDay = day;
    draft.value.effectiveAt = null;
  }
}
const pending = ref<{ signature: string; requestId: string }>();
function idFor(payload: unknown) {
  const signature = JSON.stringify(payload);
  if (pending.value?.signature !== signature)
    pending.value = { signature, requestId: crypto.randomUUID() };
  return pending.value.requestId;
}
async function save() {
  if (!draft.value) return;
  busy.value = true;
  error.value = "";
  try {
    const d = draft.value;
    const values = Object.entries(d.values)
      .filter(([, v]) => v.trim() !== "")
      .map(([metricId, value]) => ({ metricId, value: Number(value) }));
    if (values.some((v) => !Number.isFinite(v.value)))
      throw new Error("Enter valid numeric observations.");
    const payload = {
      ...d,
      references: d.references.map(({ kind, target, timezone }) => ({
        kind,
        target,
        timezone,
      })),
      values,
    };
    await apiJson("/journal/entries", {
      method: "POST",
      body: JSON.stringify({ ...payload, requestId: idFor(payload) }),
    });
    draft.value = undefined;
    pending.value = undefined;
    await Promise.all([loadList(), loadSettings()]);
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not save reflection.";
  } finally {
    busy.value = false;
  }
}
async function remove(entry: Entry) {
  if (!confirm("Delete this reflection permanently?")) return;
  busy.value = true;
  error.value = "";
  try {
    const payload = { id: entry.id, revision: entry.revision, confirm: true };
    await apiJson("/journal/entries", {
      method: "DELETE",
      body: JSON.stringify({ ...payload, requestId: idFor(payload) }),
    });
    pending.value = undefined;
    draft.value = undefined;
    await loadList();
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : "Could not delete reflection.";
  } finally {
    busy.value = false;
  }
}
async function dismiss(prompt: Prompt) {
  busy.value = true;
  try {
    const payload = { id: prompt.id, action: "dismiss" };
    await apiJson("/journal/prompts/resolve", {
      method: "POST",
      body: JSON.stringify({ ...payload, requestId: idFor(payload) }),
    });
    pending.value = undefined;
    await loadSettings();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not dismiss.";
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>
<template>
  <main class="account-page dashboard-page page-grid site-frame journal-page">
    <PageHeader title="Journal"
      ><template #actions
        ><a href="/api/account/export/account">Export account</a></template
      ></PageHeader
    >
    <PageTabs v-if="allowed" label="Journal">
      <a href="/more?view=journal#entries" :aria-current="tab==='entries'?'page':undefined">Entries</a>
      <a href="/more?view=journal#settings" :aria-current="tab==='settings'?'page':undefined">Metrics &amp; reminders</a>
    </PageTabs>
    <div class="page-body dashboard-stack">
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <p v-if="loading">Loading Journal…</p>
      <p v-else-if="!allowed">Journal is not enabled for this account.</p>
      <template v-else>
        <JournalSettings
          v-if="tab === 'settings'"
          :metrics="metrics"
          :defaults="defaults"
          :rules="rules"
          @changed="loadSettings"
        />
        <template v-else>
          <section v-if="!draft" class="journal-compose">
            <div class="journal-row"><div><h2>Today</h2><small class="muted">{{today()}}</small></div><button type="button" class="dashboard-primary" @click="newEntry">New entry</button></div>
            <button type="button" class="journal-write" @click="newEntry">Write a reflection…</button>
          </section>
          <section
            v-if="prompts.length && !draft"
            class="dashboard-panel dashboard-inset journal-section"
          >
            <h2>Optional prompts</h2>
            <article
              v-for="prompt in prompts"
              :key="prompt.id"
              class="journal-row"
            >
              <div>
                <strong>{{ prompt.label }}</strong>
                <p>{{ prompt.reference.label }}</p>
                <p>{{ prompt.prompt }}</p>
              </div>
              <div class="journal-toolbar">
                <button
                  v-if="prompt.reference.available"
                  type="button"
                  @click="reflect(prompt)"
                >
                  Reflect</button
                ><button
                  type="button"
                  :disabled="busy"
                  @click="dismiss(prompt)"
                >
                  Dismiss
                </button>
              </div>
            </article>
          </section>
          <form
            v-if="draft"
            class="dashboard-panel dashboard-inset journal-section"
            @submit.prevent="save"
          >
            <h2>{{ draft.id ? "Edit reflection" : "New reflection" }}</h2>
            <label
              >Reflection<textarea
                v-model="draft.body"
                maxlength="12000"
                rows="5"
                placeholder="What stood out?"
              ></textarea>
            </label>
            <details class="journal-context" :open="!!draft.references.length || !!draft.title"><summary>Title, date and references</summary>
            <label
              >Title (optional)<input
                v-model="draft.title"
                maxlength="160"
                placeholder="Give this reflection a title"
            /></label>
            <div class="journal-grid">
              <DatePicker
                :model-value="draft.effectiveDay"
                label="Effective date"
                @update:model-value="setDay"
              /><label
                >Time zone<input v-model="draft.timezone" required
              /></label>
            </div>
            <h3>References</h3>
            <datalist id="journal-workouts">
              <option
                v-for="workout in workouts"
                :key="workout.id"
                :value="workout.id"
              >
                {{ workout.label }}
              </option>
            </datalist>
            <div
              v-for="(r, i) in draft.references"
              :key="i"
              class="journal-ref"
            >
              <select
                v-model="r.kind"
                aria-label="Reference type"
                @change="includeDefaults"
              >
                <option v-for="k in kinds" :key="k" :value="k">
                  {{ names[k] }}
                </option>
              </select>
              <input
                v-model="r.target"
                :list="r.kind === 'workout' ? 'journal-workouts' : undefined"
                aria-label="Reference target"
                :placeholder="
                  r.kind === 'workout'
                    ? 'Workout ID'
                    : r.kind === 'calendar_week'
                      ? 'YYYY-Www'
                      : 'YYYY-MM-DD'
                "
                required
              />
              <button type="button" @click="draft.references.splice(i, 1)">
                Remove
              </button>
            </div>
            <button type="button" @click="addRef">Add reference</button>
            </details>
            <h3>Optional observations</h3>
            <div
              v-for="(_, id) in draft.values"
              :key="id"
              class="journal-observation"
            >
              <label
                >{{ metric(id)?.name || "Metric" }}
                <small
                  >{{ metric(id)?.minimum }} = {{ metric(id)?.lowAnchor }} ·
                  {{ metric(id)?.maximum }} =
                  {{ metric(id)?.highAnchor }}</small
                ><input
                  :value="draft.values[id]"
                  @input="
                    draft.values[id] = ($event.target as HTMLInputElement).value
                  "
                  type="number"
                  :min="metric(id)?.minimum"
                  :max="metric(id)?.maximum"
                  :step="metric(id)?.step"
                  placeholder="Not recorded"
              /></label>
              <button type="button" @click="removeMetric(id)">Remove</button>
            </div>
            <div v-if="suggested.length" class="journal-toolbar">
              <button
                v-for="m in suggested"
                :key="m.id"
                type="button"
                @click="addMetric(m.id)"
              >
                + {{ m.name }}
              </button>
            </div>
            <select
              aria-label="Add metric"
              :value="''"
              @change="addMetric(($event.target as HTMLSelectElement).value)"
            >
              <option value="">Add an existing metric…</option>
              <option
                v-for="m in activeMetrics.filter(
                  (m) => !(m.id in draft!.values),
                )"
                :key="m.id"
                :value="m.id"
              >
                {{ m.name }}
              </option>
            </select>
            <p v-if="!activeMetrics.length" class="muted">
              Create reusable metrics in Metrics & reminders. Unanswered fields
              are not saved.
            </p>
            <div class="journal-toolbar">
              <button type="submit" :disabled="busy">Save reflection</button
              ><button
                type="button"
                :disabled="busy"
                @click="draft = undefined"
              >
                Cancel
              </button>
            </div>
          </form>
          <section class="dashboard-panel dashboard-inset journal-section">
            <div class="journal-row"><h2>History</h2><button type="button" :aria-expanded="filtersOpen" @click="filtersOpen=true">Filters<span v-if="hasFilters"> · active</span></button></div>
            <AppSheet ref="filterSheet" :open="filtersOpen" title="History filters" close-text="Close" @close="filtersOpen=false">
            <form class="journal-grid" @submit.prevent="loadList();filterSheet?.dismiss()">
              <label
                >Search<input
                  v-model="search"
                  type="search"
                  placeholder="Search reflections"
              /></label>
              <label
                >Reference<select v-model="filterKind">
                  <option value="">All references</option>
                  <option v-for="k in kinds" :key="k" :value="k">
                    {{ names[k] }}
                  </option>
                </select></label
              >
              <label
                >Target<input
                  v-model="filterTarget"
                  placeholder="Optional ID or date"
              /></label>
              <label
                >Metric<select v-model="filterMetric">
                  <option value="">All metrics</option>
                  <option v-for="m in metrics" :key="m.id" :value="m.id">
                    {{ m.name }}
                  </option>
                </select></label
              >
              <label>From<DatePicker v-model="start" label="From" /></label
              ><label>To<DatePicker v-model="end" label="To" /></label>
              <button type="submit">Apply filters</button
              ><button
                type="button"
                @click="
                  search = '';
                  filterKind = '';
                  filterTarget = '';
                  filterMetric = '';
                  start = '';
                  end = '';
                  loadList();
                  filterSheet?.dismiss();
                "
              >
                Clear filters
              </button>
            </form>
            </AppSheet>
            <p v-if="!entries.length" class="muted">{{hasFilters?'No reflections match.':'No reflections yet.'}}</p>
            <article
              v-for="entry in entries"
              :key="entry.id"
              class="journal-entry"
            >
              <header>
                <small>{{ entry.effectiveDay }}</small>
                <div class="journal-toolbar">
                  <button type="button" @click="edit(entry)">Edit</button
                  ><button
                    type="button"
                    :disabled="busy"
                    @click="remove(entry)"
                  >
                    Delete
                  </button>
                </div>
              </header>
              <h3 v-if="entry.title">{{ entry.title }}</h3>
              <p class="journal-body">{{ entry.body }}</p>
              <div class="journal-toolbar">
                <template
                  v-for="r in entry.references"
                  :key="r.kind + r.target + r.timezone"
                  ><a v-if="r.url" :href="r.url">{{ r.label }}</a
                  ><span v-else class="muted">{{
                    r.label || r.target
                  }}</span></template
                >
              </div>
              <div class="journal-toolbar">
                <span v-for="v in entry.values" :key="v.metricId"
                  >{{ metric(v.metricId)?.name || "Metric" }}:
                  <strong>{{ v.value }}</strong>
                  {{ metric(v.metricId)?.unit }}</span
                >
              </div>
            </article>
            <button v-if="next !== null" type="button" @click="loadList(true)">
              Load more
            </button>
          </section>
        </template>
      </template>
    </div>
  </main>
</template>
<style src="./journal.css"></style>

<style scoped>
.journal-compose{display:grid;gap:10px;padding:4px 0 16px;border-bottom:1px solid var(--line)}
.journal-compose h2{margin:0;font-size:1.05rem}
.journal-write{width:100%;min-height:84px;text-align:left;color:var(--muted);background:var(--panel)}
.journal-context{display:grid;gap:10px}
.journal-context[open]>summary{margin-bottom:10px}
.journal-context:not([open]){display:block}
.journal-context>label,.journal-context>div,.journal-context>button{margin-top:8px}
</style>
