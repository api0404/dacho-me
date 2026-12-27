<script setup lang="ts">
import RowMenu from "../../shared/RowMenu.vue";
import { computed, nextTick, onMounted, ref } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import { locationUrl } from "../../shared/navigation";
import DatePicker from "../../shared/DatePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { apiJson } from "../../shared/api";
import { formatDate } from "../../shared/format";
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
const tab = computed(() =>
  locationUrl.value.hash === "#settings" ? "settings" : "entries",
);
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
  error = ref(""),
  loadFailed = ref(false);
const search = ref(""),
  filterKind = ref<Kind | "">(""),
  filterTarget = ref(""),
  filterMetric = ref(""),
  start = ref(""),
  end = ref("");
const hasFilters = computed(
  () =>
    !!(
      search.value ||
      filterKind.value ||
      filterTarget.value ||
      filterMetric.value ||
      start.value ||
      end.value
    ),
);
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
const dateOpen = ref(false);
const searchOpen = ref(false);
const observationsOpen = ref(false);
const contextDay = computed(() => draft.value?.effectiveDay ?? today());
const dayWorkouts = computed(() =>
  workouts.value.filter((w) => w.day === contextDay.value),
);
const hasNutrition = computed(() =>
  nutritionDays.value.includes(contextDay.value),
);
const formattedDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
/** Linked days read as dates, and the entry's own day needs no date at all. */
const linkText = (r: Reference, day: string) =>
  !isDay(r.target)
    ? r.label || r.target
    : r.target === day
      ? names[r.kind]
      : names[r.kind] + " · " + formatDate(r.target);
const referenceLabel = (r: Reference) =>
  r.kind === "workout"
    ? (workouts.value.find((w) => w.id === r.target)?.label ?? "Workout")
    : names[r.kind] +
      " · " +
      (isDay(r.target) ? formatDate(r.target) : r.target);
const availableMetrics = computed(() =>
  activeMetrics.value.filter((m) => !(m.id in (draft.value?.values ?? {}))),
);
const canSave = computed(
  () =>
    !!draft.value &&
    (!!draft.value.body.trim() ||
      !!draft.value.title.trim() ||
      Object.values(draft.value.values).some((v) => v.trim() !== "")),
);
function focusEditor() {
  void nextTick(() => editor.value?.focus());
}
function resetEditorPanels() {
  dateOpen.value = false;
  metadataOpen.value = false;
  observationsOpen.value = false;
}
function attachContext(kind: Kind, target: string, day: string) {
  if (!draft.value) {
    removedMetrics.value.clear();
    resetEditorPanels();
    draft.value = { ...blank(), effectiveDay: day };
  }
  if (busy.value) return;
  if (
    !draft.value.references.some(
      (r) => r.kind === kind && r.target === target,
    ) &&
    draft.value.references.length < 12
  )
    draft.value.references.push({
      kind,
      target,
      timezone: draft.value.timezone,
    });
  includeDefaults();
  focusEditor();
}
function cancelDraft() {
  if (canSave.value && !confirm("Discard unsaved changes?")) return;
  resetDraft();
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
function resetDraft() {
  removedMetrics.value.clear();
  resetEditorPanels();
  draft.value = blank();
  includeDefaults();
}
const hasDraftChanges = computed(
  () =>
    canSave.value ||
    !!draft.value?.id ||
    !!draft.value?.promptId ||
    !!draft.value?.references.length ||
    draft.value?.effectiveDay !== today(),
);
function toggleObservations() {
  observationsOpen.value = !observationsOpen.value;
}
function edit(entry: Entry) {
  if (
    busy.value ||
    (hasDraftChanges.value &&
      draft.value &&
      !confirm("Replace the current draft?"))
  )
    return;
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
  if (
    busy.value ||
    (draft.value &&
      hasDraftChanges.value &&
      !confirm("Replace the current draft?"))
  )
    return;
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
      loadFailed.value = false;
      entries.value = append ? [...entries.value, ...r.items] : r.items;
      next.value = r.nextOffset;
    }
  } catch (e) {
    if (token === serial) {
      loadFailed.value = true;
      error.value = e instanceof Error ? e.message : "Could not load Journal.";
    }
  }
}
const valueUnit = (m?: Metric) =>
  m?.unit === "rating" ? "/ " + m.maximum : (m?.unit ?? "");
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
    if (
      appUser.value?.role === "admin" ||
      appGrants.value?.boostcamp ||
      appGrants.value?.nutrition
    ) {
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
      attachContext(
        initialKind,
        initialTarget,
        day &&
          /^\d{4}-\d{2}-\d{2}$/.test(day) &&
          Number.isFinite(Date.parse(day))
          ? day
          : today(),
      );
    }
  } catch (e) {
    loadFailed.value = true;
    error.value = e instanceof Error ? e.message : "Could not load Journal.";
  } finally {
    if (allowed.value && !draft.value) resetDraft();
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
    pending.value = undefined;
    await Promise.all([loadList(), loadSettings()]);
    resetDraft();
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
    if (draft.value?.id === entry.id) resetDraft();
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
        <a
          v-if="allowed"
          class="journal-settings-link"
          :href="
            tab === 'settings'
              ? '/more?view=journal#entries'
              : '/more?view=journal#settings'
          "
        >
          <AppIcon
            :name="tab === 'settings' ? 'back' : 'settings'"
            :size="20"
          />
          <span class="visually-hidden">{{
            tab === "settings" ? "Back to journal" : "Metrics & reminders"
          }}</span>
        </a>
      </template>
    </PageHeader>
    <div class="page-body dashboard-stack">
      <InlineNotice v-if="error" tone="error"
        >{{ error }}
        <button v-if="loadFailed" type="button" @click="load">
          Retry
        </button></InlineNotice
      >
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
          <div class="journal-writing-column">
            <section
              v-if="prompts.length && !hasDraftChanges"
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
            <section v-if="draft" class="journal-composer page-section-flush">
              <div class="journal-row journal-date-heading">
                <div>
                  <p class="journal-eyebrow">
                    {{ formattedDay(draft.effectiveDay) }}
                  </p>
                  <h2>
                    {{
                      draft.id
                        ? "Edit reflection"
                        : draft.effectiveDay === today()
                          ? "Today"
                          : "Reflection"
                    }}
                  </h2>
                </div>
                <div class="journal-toolbar">
                  <button
                    v-if="hasDraftChanges"
                    type="button"
                    :disabled="busy"
                    class="journal-icon-button"
                    aria-label="Discard draft"
                    title="Discard draft"
                    @click="cancelDraft"
                  >
                    <AppIcon name="close" :size="20" />
                  </button>
                  <button
                    type="button"
                    class="journal-icon-button"
                    aria-label="Change date"
                    title="Change date"
                    :aria-expanded="dateOpen"
                    @click="dateOpen = !dateOpen"
                  >
                    <AppIcon name="calendar" :size="20" />
                  </button>
                </div>
              </div>
              <div v-if="dateOpen" class="journal-date-options">
                <DatePicker
                  :model-value="draft.effectiveDay"
                  label="Effective date"
                  @update:model-value="setDay"
                />
              </div>
              <form
                class="journal-section journal-editor"
                @submit.prevent="save"
              >
                <input
                  v-if="draft.title && !metadataOpen"
                  v-model="draft.title"
                  class="journal-title"
                  aria-label="Entry title"
                  maxlength="160"
                  placeholder="Title"
                />
                <label class="journal-writing-label">
                  <span class="visually-hidden">Reflection</span>
                  <textarea
                    ref="editor"
                    v-model="draft.body"
                    maxlength="12000"
                    rows="6"
                    placeholder="What’s on your mind?"
                  ></textarea>
                </label>
                <div v-if="draft.references.length" class="journal-chips">
                  <span
                    v-for="(r, i) in draft.references"
                    :key="i"
                    class="journal-chip"
                    >{{ referenceLabel(r) }}</span
                  >
                </div>
                <div class="journal-toolbar journal-editor-actions">
                  <button
                    type="button"
                    class="journal-icon-button"
                    aria-label="Title and links"
                    title="Title and links"
                    :aria-expanded="metadataOpen"
                    @click="metadataOpen = !metadataOpen"
                  >
                    <AppIcon name="link" :size="20" />
                  </button>
                  <button
                    type="button"
                    class="journal-icon-button"
                    aria-label="Add observation"
                    title="Add observation"
                    :aria-expanded="observationsOpen"
                    @click="toggleObservations"
                  >
                    <AppIcon name="listPlus" :size="20" />
                  </button>
                  <span
                    v-if="Object.keys(draft.values).length && !observationsOpen"
                    class="muted journal-metric-count"
                    >{{ Object.keys(draft.values).length }}
                    {{
                      Object.keys(draft.values).length === 1
                        ? "metric"
                        : "metrics"
                    }}</span
                  >
                  <button
                    type="submit"
                    class="dashboard-primary journal-save"
                    :disabled="busy || !canSave"
                  >
                    Save entry
                  </button>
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
                      :list="
                        r.kind === 'workout' ? 'journal-workouts' : undefined
                      "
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
                    <button
                      type="button"
                      @click="draft.references.splice(i, 1)"
                    >
                      Remove
                    </button>
                  </div>
                  <button type="button" @click="addRef">Add reference</button>
                </div>
                <div
                  v-if="observationsOpen"
                  class="journal-extra journal-section"
                >
                  <h3>Observations <span class="muted">· optional</span></h3>
                  <div
                    v-for="(_, id) in draft.values"
                    :key="id"
                    class="journal-observation"
                  >
                    <label
                      >{{ metric(id)?.name || "Metric" }}
                      <small
                        >{{ metric(id)?.minimum }} =
                        {{ metric(id)?.lowAnchor }} ·
                        {{ metric(id)?.maximum }} =
                        {{ metric(id)?.highAnchor }}</small
                      ><input
                        :value="draft.values[id]"
                        @input="
                          draft.values[id] = (
                            $event.target as HTMLInputElement
                          ).value
                        "
                        type="number"
                        :min="metric(id)?.minimum"
                        :max="metric(id)?.maximum"
                        :step="metric(id)?.step"
                        placeholder="Not recorded"
                    /></label>
                    <button type="button" @click="removeMetric(id)">
                      Remove
                    </button>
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
                    @change="
                      addMetric(($event.target as HTMLSelectElement).value)
                    "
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
                    <a href="/more?view=journal#settings"
                      >Create reusable metrics</a
                    >
                    in Journal settings.
                  </p>
                </div>
              </form>
            </section>
            <section class="journal-day-context page-section-flush">
              <h2>
                {{ contextDay === today() ? "Today's context" : "Day context" }}
              </h2>
              <div
                v-if="dayWorkouts.length || hasNutrition"
                class="journal-context-cards"
              >
                <button
                  v-for="workout in dayWorkouts"
                  :key="workout.id"
                  type="button"
                  class="journal-context-card"
                  :disabled="
                    busy ||
                    !!draft?.references.some(
                      (r) => r.kind === 'workout' && r.target === workout.id,
                    )
                  "
                  @click="attachContext('workout', workout.id, contextDay)"
                >
                  <span class="journal-context-title"
                    ><AppIcon name="training" :size="20" /><strong
                      >Workout</strong
                    ></span
                  ><span>{{ workout.label }}</span
                  ><small>{{
                    draft?.references.some(
                      (r) => r.kind === "workout" && r.target === workout.id,
                    )
                      ? "Linked to entry"
                      : "+ Add reflection"
                  }}</small>
                </button>
                <button
                  v-if="hasNutrition"
                  type="button"
                  class="journal-context-card"
                  :disabled="
                    busy ||
                    !!draft?.references.some(
                      (r) =>
                        r.kind === 'nutrition_day' && r.target === contextDay,
                    )
                  "
                  @click="
                    attachContext('nutrition_day', contextDay, contextDay)
                  "
                >
                  <span class="journal-context-title"
                    ><AppIcon name="nutrition" :size="20" /><strong
                      >Nutrition</strong
                    ></span
                  ><span>Daily summary</span
                  ><small>{{
                    draft?.references.some(
                      (r) =>
                        r.kind === "nutrition_day" && r.target === contextDay,
                    )
                      ? "Linked to entry"
                      : "+ Add reflection"
                  }}</small>
                </button>
              </div>
              <p v-else class="muted">
                {{
                  loadFailed
                    ? "Tracked events could not be loaded."
                    : "No tracked events for this day."
                }}
              </p>
            </section>
          </div>
          <section class="journal-timeline journal-section page-section-flush">
            <div class="journal-row">
              <h2>Timeline</h2>
              <div class="journal-toolbar">
                <button
                  type="button"
                  class="journal-icon-button"
                  aria-label="Search timeline"
                  title="Search timeline"
                  :aria-expanded="searchOpen"
                  @click="searchOpen = !searchOpen"
                >
                  <AppIcon name="search" :size="20" />
                </button>
                <button
                  type="button"
                  class="journal-icon-button"
                  aria-label="Filters"
                  title="Filters"
                  :aria-expanded="filtersOpen"
                  @click="filtersOpen = true"
                >
                  <AppIcon name="filter" :size="20" />
                </button>
              </div>
            </div>
            <form
              v-if="searchOpen"
              class="journal-inline-search"
              @submit.prevent="loadList()"
            >
              <input
                v-model="search"
                aria-label="Search timeline"
                type="search"
                placeholder="Search journal"
              /><button type="submit">Search</button>
            </form>
            <div v-if="hasFilters" class="journal-row journal-filter-state">
              <span class="muted">Showing filtered entries</span>
              <button
                type="button"
                @click="
                  search = '';
                  filterKind = '';
                  filterTarget = '';
                  filterMetric = '';
                  start = '';
                  end = '';
                  loadList();
                "
              >
                Clear filters
              </button>
            </div>
            <AppSheet
              ref="filterSheet"
              :open="filtersOpen"
              title="Timeline filters"
              close-text="Close"
              @close="filtersOpen = false"
            >
              <form
                class="journal-grid"
                @submit.prevent="
                  loadList();
                  filterSheet?.dismiss();
                "
              >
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
            <div v-if="!entries.length" class="journal-empty muted">
              <p v-if="!hasFilters && !loadFailed">
                {{
                  new Intl.DateTimeFormat("en-GB", {
                    month: "long",
                    year: "numeric",
                    timeZone: "UTC",
                  }).format(new Date(contextDay + "T12:00:00Z"))
                }}
              </p>
              <p>
                {{
                  loadFailed
                    ? "Your entries could not be loaded."
                    : hasFilters
                      ? "No reflections match."
                      : "Your entries will appear here."
                }}
              </p>
            </div>
            <template v-for="(entry, index) in entries" :key="entry.id">
              <h3
                v-if="
                  index === 0 ||
                  entries[index - 1].effectiveDay !== entry.effectiveDay
                "
                class="journal-day-heading"
              >
                {{ formattedDay(entry.effectiveDay) }}
              </h3>
              <article class="journal-entry">
                <header>
                  <small>{{
                    entry.effectiveAt
                      ? new Date(entry.effectiveAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: entry.timezone,
                        })
                      : "Reflection"
                  }}</small>
                  <RowMenu label="Entry actions">
                    <button type="button" @click="edit(entry)">Edit</button>
                    <button
                      type="button"
                      class="danger"
                      :disabled="busy"
                      @click="remove(entry)"
                    >
                      Delete
                    </button>
                  </RowMenu>
                </header>
                <h3 v-if="entry.title">{{ entry.title }}</h3>
                <p class="journal-body">{{ entry.body }}</p>
                <div class="journal-toolbar">
                  <template
                    v-for="r in entry.references"
                    :key="r.kind + r.target + r.timezone"
                    ><a v-if="r.url" :href="r.url">{{
                      linkText(r, entry.effectiveDay)
                    }}</a
                    ><span v-else class="muted">{{
                      linkText(r, entry.effectiveDay)
                    }}</span></template
                  >
                </div>
                <div class="journal-toolbar">
                  <span v-for="v in entry.values" :key="v.metricId"
                    >{{ metric(v.metricId)?.name || "Metric" }}:
                    <strong>{{ v.value }}</strong>
                    {{ valueUnit(metric(v.metricId)) }}</span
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
.journal-page .page-body {
  grid-template-columns: minmax(0, 1fr);
  container: journal-content / inline-size;
}
.journal-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 24px;
  width: 100%;
  min-width: 0;
}
.journal-writing-column {
  display: grid;
  align-content: start;
  gap: 24px;
  min-width: 0;
}
.journal-composer,
.journal-day-context {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.journal-day-context {
  border-block-start: 1px solid var(--line);
  padding-block-start: 16px;
}
.journal-workspace h2 {
  margin: 0;
  font-size: 1.15rem;
}
.journal-date-heading h2 {
  font-size: 1.3rem;
}
.journal-eyebrow {
  color: var(--muted);
  font-size: 0.95rem;
  margin: 0 0 5px;
}
.journal-page form.journal-editor {
  width: 100%;
  max-width: none;
  box-sizing: border-box;
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 14px;
  padding: 16px;
  gap: 12px;
}
.journal-editor .journal-writing-label textarea {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 4px 0;
  min-height: 180px;
  line-height: 1.65;
  font-size: 1rem;
  font-weight: 400;
}
.journal-editor .journal-writing-label textarea:focus {
  outline-offset: 4px;
}
.journal-editor .journal-title {
  font-size: 1.25rem;
  font-weight: 600;
}
.journal-editor-actions {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  gap: 2px;
}
.journal-page .journal-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  min-height: 36px;
  padding: 7px;
  border: 0;
  color: var(--muted);
}
.journal-settings-link {
  display: inline-flex;
  align-items: center;
  padding: 8px;
  color: var(--muted);
}
.journal-page .journal-save {
  margin-inline-start: auto;
  background: var(--text);
  color: var(--bg);
  border-color: transparent;
  padding: 9px 14px;
  font-weight: 600;
}
.journal-page .journal-save:hover:not(:disabled) {
  background: var(--text);
  opacity: 0.85;
}
.journal-extra {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.journal-context {
  display: grid;
  gap: 10px;
}
.journal-date-options {
  max-width: 300px;
}
.journal-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.journal-chip {
  padding: 5px 10px;
  border: 1px solid var(--line);
  border-radius: 20px;
  font-size: 0.82rem;
  overflow-wrap: anywhere;
}
.journal-metric-count {
  font-size: 0.75rem;
}
.journal-context-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  align-items: stretch;
  gap: 10px;
}
.journal-page .journal-context-card {
  width: 100%;
  box-sizing: border-box;
  display: grid;
  align-content: start;
  gap: 5px;
  text-align: left;
  min-width: 0;
  min-height: 100px;
  padding: 14px;
  background: var(--panel);
  border-radius: 10px;
}
.journal-context-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.journal-context-card strong,
.journal-context-card span {
  overflow-wrap: anywhere;
}
.journal-context-card small {
  color: var(--muted);
}
.journal-day-context > h2 {
  color: var(--muted);
  font-size: 0.95rem;
  font-weight: 400;
}
.journal-timeline {
  align-content: start;
  gap: 12px;
  border-top: 1px solid var(--line);
  padding-top: 20px;
  min-width: 0;
}
.journal-timeline .journal-day-heading {
  font-size: 0.82rem;
  color: var(--muted);
  font-weight: 500;
  margin: 10px 0 0;
}
.journal-timeline .journal-entry {
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 14px 18px;
  background: var(--panel);
  gap: 10px;
}
.journal-timeline .journal-body {
  line-height: 1.65;
}
.journal-filter-state {
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
.journal-empty {
  padding: 10px 4px;
}
.journal-empty p {
  margin: 4px 0;
}
.journal-page form.journal-inline-search {
  display: flex;
  max-width: none;
  gap: 8px;
}
.journal-inline-search input {
  flex: 1;
  min-width: 0;
}
/* Desktop uses the same content width as the other workspace modules.
   The writing column stays primary; history remains visible while composing.
   Use actual available space rather than assuming viewport width. */
@container journal-content (min-width: 920px) {
  .journal-workspace {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: clamp(24px, 3cqi, 40px);
  }
  .journal-writing-column {
    gap: 28px;
  }
  .journal-timeline {
    border-top: 0;
    border-inline-start: 1px solid var(--line);
    padding-block-start: 0;
    padding-inline-start: clamp(20px, 2cqi, 32px);
  }
  .journal-timeline > .journal-row:first-child {
    min-height: 44px;
  }
  .journal-editor .journal-writing-label textarea {
    min-height: clamp(240px, 25vh, 320px);
  }
  .journal-context-cards {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  }
}
@media (max-width: 480px) {
  .journal-workspace,
  .journal-writing-column {
    gap: 20px;
  }
  .journal-editor .journal-writing-label textarea {
    min-height: 150px;
  }
  .journal-page form.journal-editor {
    padding: 12px;
  }
}
</style>
