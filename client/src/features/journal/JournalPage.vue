<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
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
const workouts = ref<{ id: string; label: string; day?: string | null }[]>([]);
const nutritionDays = ref<string[]>([]);
const editor = ref<HTMLTextAreaElement>();
const metadataOpen = ref(false);
const observationsOpen = ref(false);
const contextDay = computed(() => draft.value?.effectiveDay ?? today());
const dayWorkouts = computed(() => workouts.value.filter(w => w.day === contextDay.value));
const hasNutrition = computed(() => nutritionDays.value.includes(contextDay.value));
const formattedDay = (day: string) => new Intl.DateTimeFormat("en-GB", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(day + "T12:00:00Z"));
const referenceLabel = (r: Reference) => r.kind === "workout"
  ? workouts.value.find(w => w.id === r.target)?.label ?? "Workout"
  : names[r.kind] + " · " + r.target;
const availableMetrics = computed(() => activeMetrics.value.filter(m => !(m.id in (draft.value?.values ?? {}))));
const canSave = computed(() => !!draft.value && (
  !!draft.value.body.trim() || !!draft.value.title.trim() ||
  Object.values(draft.value.values).some(v => v.trim() !== "")
));
function focusEditor() {
  void nextTick(() => editor.value?.focus());
}
function resetEditorPanels() {
  metadataOpen.value = false;
  observationsOpen.value = false;
}
function attachContext(kind: Kind, target: string, day: string) {
  if (!draft.value) {
    removedMetrics.value.clear();
    resetEditorPanels();
    draft.value = { ...blank(), effectiveDay: day };
  }
  if (!draft.value.references.some(r => r.kind === kind && r.target === target) && draft.value.references.length < 12)
    draft.value.references.push({ kind, target, timezone: draft.value.timezone });
  includeDefaults();
  focusEditor();
}
function cancelDraft() {
  if (canSave.value && !confirm("Discard unsaved changes?")) return;
  draft.value = undefined;
  pending.value = undefined;
}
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
  resetEditorPanels();
  draft.value = blank();
  includeDefaults();
  focusEditor();
}
function edit(entry: Entry) {
  if (draft.value && !confirm("Replace the current draft?")) return;
  removedMetrics.value.clear();
  resetEditorPanels();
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
  focusEditor();
}
function reflect(prompt: Prompt) {
  removedMetrics.value.clear();
  resetEditorPanels();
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
  focusEditor();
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
    if (appUser.value?.role === "admin" || appGrants.value?.boostcamp || appGrants.value?.nutrition) {
      try {
        const options = await apiJson<{
          workouts: { id: string; label: string; day?: string | null }[];
          nutritionDays?: string[];
        }>("/journal/reference-options", { cache: "no-store" });
        workouts.value = options.workouts;
        nutritionDays.value = options.nutritionDays ?? [];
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
    } else if (initialKind && kinds.includes(initialKind) && initialTarget) {
      const day = p.get("day");
      attachContext(initialKind, initialTarget, day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) ? day : today());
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
  if (!draft.value || !canSave.value || busy.value) return;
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
    // A standalone entry must not disappear behind an earlier contextual filter.
    if (hasFilters.value && !d.id) {
      search.value = "";
      filterKind.value = "";
      filterTarget.value = "";
      filterMetric.value = "";
      start.value = "";
      end.value = "";
    }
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
    <PageHeader title="Journal">
      <template #actions>
        <a v-if="allowed" class="journal-settings-link" :href="tab === 'settings' ? '/more?view=journal#entries' : '/more?view=journal#settings'">
          {{ tab === 'settings' ? 'Back to journal' : 'Metrics & reminders' }}
        </a>
      </template>
    </PageHeader>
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
        <div v-else class="journal-workspace">
          <section v-if="!draft" class="journal-compose">
            <div class="journal-row">
              <div><p class="journal-eyebrow">{{ formattedDay(today()) }}</p><h2>Today</h2></div>
              <button type="button" class="dashboard-primary" @click="newEntry">New entry</button>
            </div>
            <button type="button" class="journal-write" @click="newEntry">What’s on your mind?<span>Write a reflection…</span></button>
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
            class="journal-section journal-editor"
            @submit.prevent="save"
          >
            <div class="journal-row">
              <div><p class="journal-eyebrow">{{ formattedDay(draft.effectiveDay) }}</p><h2>{{ draft.id ? "Edit reflection" : draft.effectiveDay === today() ? "Today" : "New reflection" }}</h2></div>
              <button type="button" :disabled="busy" @click="cancelDraft">Cancel</button>
            </div>
            <input v-if="draft.title && !metadataOpen" v-model="draft.title" class="journal-title" aria-label="Entry title" maxlength="160" placeholder="Title" />
            <label class="journal-writing-label">
              <span class="visually-hidden">Reflection</span>
              <textarea ref="editor" v-model="draft.body" maxlength="12000" rows="7" placeholder="What’s on your mind?"></textarea>
            </label>
            <div v-if="draft.references.length" class="journal-chips">
              <span v-for="(r,i) in draft.references" :key="i" class="journal-chip">{{ referenceLabel(r) }}</span>
            </div>
            <div class="journal-toolbar journal-editor-actions">
              <button type="button" :aria-expanded="metadataOpen" @click="metadataOpen = !metadataOpen">Title, date & links</button>
              <button type="button" :aria-expanded="observationsOpen || !!Object.keys(draft.values).length" @click="observationsOpen = !observationsOpen">+ Observation</button>
              <button type="submit" class="dashboard-primary journal-save" :disabled="busy || !canSave">Save reflection</button>
            </div>
            <div v-if="metadataOpen" class="journal-context journal-extra">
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
            </div>
            <div v-if="observationsOpen || Object.keys(draft.values).length || suggested.length" class="journal-extra journal-section">
            <h3>Observations <span class="muted">· optional</span></h3>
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
              v-if="availableMetrics.length"
              aria-label="Add metric"
              :value="''"
              @change="addMetric(($event.target as HTMLSelectElement).value)"
            >
              <option value="">Add an existing metric…</option>
              <option
                v-for="m in availableMetrics"
                :key="m.id"
                :value="m.id"
              >
                {{ m.name }}
              </option>
            </select>
            <p v-if="!activeMetrics.length" class="muted">
              <a href="/more?view=journal#settings">Create reusable metrics</a> in Journal settings.
            </p>
            </div>
          </form>
          <section class="journal-day-context">
            <h2>{{ contextDay === today() ? "Today's context" : "Day context" }}</h2>
            <div class="journal-context-cards">
              <button v-for="workout in dayWorkouts" :key="workout.id" type="button" class="journal-context-card"
                :disabled="busy || !!draft?.references.some(r => r.kind === 'workout' && r.target === workout.id)"
                @click="attachContext('workout', workout.id, contextDay)">
                <AppIcon name="gymOccupancy" /><strong>{{ workout.label }}</strong><small>Reflect on workout</small>
              </button>
              <button v-if="hasNutrition" type="button" class="journal-context-card"
                :disabled="busy || !!draft?.references.some(r => r.kind === 'nutrition_day' && r.target === contextDay)"
                @click="attachContext('nutrition_day', contextDay, contextDay)">
                <strong>Nutrition</strong><small>Reflect on nutrition</small>
              </button>
              <button type="button" class="journal-context-card"
                :disabled="busy || !!draft?.references.some(r => r.kind === 'calendar_day' && r.target === contextDay)"
                @click="attachContext('calendar_day', contextDay, contextDay)">
                <AppIcon name="calendar" /><strong>Daily reflection</strong><small>Link to {{ contextDay }}</small>
              </button>
            </div>
          </section>
          <section class="journal-timeline journal-section">
            <div class="journal-row"><h2>Timeline</h2><button type="button" :aria-expanded="filtersOpen" @click="filtersOpen=true">Filters<span v-if="hasFilters"> · active</span></button></div>
            <div v-if="hasFilters" class="journal-row journal-filter-state">
              <span class="muted">Showing filtered entries</span>
              <button type="button" @click="search = ''; filterKind = ''; filterTarget = ''; filterMetric = ''; start = ''; end = ''; loadList()">Clear filters</button>
            </div>
            <AppSheet ref="filterSheet" :open="filtersOpen" title="Timeline filters" close-text="Close" @close="filtersOpen=false">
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
            <template v-for="(entry, index) in entries" :key="entry.id">
            <h3 v-if="index === 0 || entries[index - 1].effectiveDay !== entry.effectiveDay" class="journal-day-heading">{{ formattedDay(entry.effectiveDay) }}</h3>
            <article class="journal-entry">
              <header>
                <small>{{ entry.effectiveAt ? new Date(entry.effectiveAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: entry.timezone }) : 'Reflection' }}</small>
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
            </template>
            <button v-if="next !== null" type="button" @click="loadList(true)">
              Load more
            </button>
          </section>
        </div>
      </template>
    </div>
  </main>
</template>
<style src="./journal.css"></style>

<style scoped>
.journal-page .page-body { grid-template-columns: minmax(0, 1fr); }
.journal-workspace { display: grid; gap: 30px; width: 100%; max-width: 860px; margin-inline: auto; min-width: 0; }
.journal-compose, .journal-day-context { display: grid; gap: 12px; min-width: 0; }
.journal-workspace h2 { margin: 0; font-size: 1.15rem; }
.journal-compose h2, .journal-editor h2 { font-size: 1.65rem; }
.journal-eyebrow { color: var(--muted); font-size: .82rem; margin: 0 0 5px; }
.journal-page .journal-write { display: grid; gap: 8px; width: 100%; min-height: 120px; padding: 18px; text-align: left; font-size: 1.2rem; color: var(--muted); background: var(--panel); }
.journal-write span { font-size: .85rem; }
.journal-page form.journal-editor { width: 100%; max-width: none; box-sizing: border-box; border: 1px solid var(--line); background: var(--panel); border-radius: 14px; padding: clamp(14px, 3vw, 24px); gap: 16px; }
.journal-editor .journal-writing-label textarea { border: 0; border-radius: 0; background: transparent; padding: 6px 0; min-height: 180px; line-height: 1.7; font-size: 1.08rem; }
.journal-editor .journal-writing-label textarea:focus { outline-offset: 4px; }
.journal-editor .journal-title { font-size: 1.25rem; font-weight: 600; }
.journal-editor-actions { border-top: 1px solid var(--line); padding-top: 12px; }
.journal-save { margin-inline-start: auto; }
.journal-extra { border-top: 1px solid var(--line); padding-top: 12px; }
.journal-context { display: grid; gap: 10px; }
.journal-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.journal-chip { padding: 5px 10px; border: 1px solid var(--line); border-radius: 20px; font-size: .82rem; overflow-wrap: anywhere; }
.journal-context-cards { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 190px),1fr)); align-items: stretch; gap: 10px; }
.journal-page .journal-context-card { width: 100%; box-sizing: border-box; display: grid; align-content: start; gap: 7px; text-align: left; min-width: 0; min-height: 86px; padding: 12px; background: var(--panel); }
.journal-context-card strong { overflow-wrap: anywhere; }
.journal-context-card small { color: var(--muted); }
.journal-timeline { gap: 12px; }
.journal-timeline .journal-day-heading { font-size: .82rem; color: var(--muted); font-weight: 500; margin: 10px 0 0; }
.journal-timeline .journal-entry { border: 1px solid var(--line); border-radius: 12px; padding: 14px 18px; background: var(--panel); gap: 10px; }
.journal-timeline .journal-body { line-height: 1.65; }
.journal-filter-state { padding: 8px 0; border-bottom: 1px solid var(--line); }
@media (max-width: 480px) { .journal-workspace { gap: 24px; } .journal-page .journal-save { width: 100%; margin: 0; } .journal-editor .journal-writing-label textarea { min-height: 150px; } }
</style>
