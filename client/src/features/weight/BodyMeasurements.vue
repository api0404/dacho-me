<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { usePageRefresh } from "../../shared/pageRefresh";
import { useViewPreference } from "../../shared/mobile/preferences";
import PageToolbar from "../../shared/PageToolbar.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { computed, nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { formatDay, today } from "../nutrition/types";
import TrainingChart from "../training/TrainingChart.vue";
import MeasurementIllustration from "./MeasurementIllustration.vue";
import { periodStart } from "../training/model";
import {
  bodyGroups,
  cm,
  formatValue,
  guidance,
  ratioReading,
  ratios,
  reading,
  type BodyRow,
} from "./bodyModel";

const fields = ref<string[]>([]);
const hasNotes = ref(false);
const rows = ref<BodyRow[]>([]);
const metric = ref("");
const ranges = [30, 90, 180, 365, 0];
const range = useViewPreference("body-measurements:history-range", 90, ranges);
const selectedRatio = ref(0);
const day = ref(today());
const notes = ref("");
const draft = ref<Record<string, number | string>>({});
const editing = ref<BodyRow>();
const formHeading = ref<HTMLElement>();
const busy = ref(true);
const readingsLoaded = ref(false);
const error = ref("");
const message = ref("");
const showReferences = ref(false);
let pending: { fingerprint: string; booking: string } | undefined;

const known = bodyGroups.flatMap((group) => group.names.map(cm));
const groups = computed(() =>
  [
    ...bodyGroups.map((group) => ({
      label: group.label,
      fields: group.names.map(cm).filter((name) => fields.value.includes(name)),
    })),
    {
      label: "Other",
      fields: fields.value.filter((name) => !known.includes(name)),
    },
  ].filter((group) => group.fields.length),
);
const labels = computed(() => [
  ...known.filter((name) => fields.value.includes(name)),
  ...fields.value.filter((name) => !known.includes(name)),
]);
const mode = ref<"quick" | "guided">("quick");
const wizardStep = ref(-1);
const selectedFields = ref<string[]>([]);
const wizardFields = computed(() =>
  labels.value.filter((name) => selectedFields.value.includes(name)),
);
const currentField = computed(() => wizardFields.value[wizardStep.value]);
const validValue = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000000;
const recorded = computed(() => labels.value.filter((name) => validValue(draft.value[name])));
const invalidFields = computed(() =>
  labels.value.filter((name) => {
    const value = draft.value[name];
    return value !== undefined && value !== "" && !validValue(value);
  }),
);
const reviewFields = computed(() =>
  labels.value.filter((name) =>
    selectedFields.value.includes(name) || recorded.value.includes(name) || invalidFields.value.includes(name),
  ),
);
const stepHeading = ref<HTMLElement>();
async function goToStep(index: number) {
  wizardStep.value = index;
  await nextTick();
  stepHeading.value?.focus();
}
function startGuided() {
  if (mode.value === "guided") return;
  mode.value = "guided";
  if (wizardStep.value === -1) selectedFields.value = [...labels.value];
}
function selectGroup(names: string[]) {
  selectedFields.value = [...names];
}
function reviewEdit(name: string) {
  if (!selectedFields.value.includes(name))
    selectedFields.value = [...selectedFields.value, name];
  void goToStep(wizardFields.value.indexOf(name));
}
function skipCurrent() {
  if (currentField.value) delete draft.value[currentField.value];
  void goToStep(wizardStep.value + 1);
}
function submitForm() {
  if (mode.value === "quick") return save();
  if (wizardStep.value === wizardFields.value.length) {
    if (recorded.value.length && !invalidFields.value.length) return save();
    return;
  }
  if (wizardStep.value === -1 && wizardFields.value.length)
    return goToStep(0);
  if (currentField.value && validValue(draft.value[currentField.value]))
    return goToStep(wizardStep.value + 1);
}
const unit = computed(() => metric.value.match(/\(([^)]+)\)$/)?.[1] ?? "");
const chronological = computed(() =>
  [...rows.value].sort((a, b) => b.day.localeCompare(a.day)),
);
const filtered = computed(() =>
  range.value
    ? chronological.value.filter((row) => row.day >= periodStart(range.value))
    : chronological.value,
);
const reference = computed(() => {
  const latest = new Map<string, number>();
  for (const row of chronological.value)
    for (const { field, value } of row.values)
      if (!latest.has(field)) latest.set(field, value);
  return latest;
});
function pointsFor(list: BodyRow[]) {
  return [...list].reverse().flatMap((row) => {
    const value = reading(row, metric.value);
    return value !== undefined ? [{ date: row.day, value, detail: "" }] : [];
  });
}
const points = computed(() => pointsFor(filtered.value));
const latest = computed(() => pointsFor(chronological.value).at(-1));
const delta = computed(() =>
  points.value.length > 1
    ? points.value.at(-1)!.value - points.value[0].value
    : null,
);
const percent = computed(() =>
  delta.value !== null && points.value[0].value > 0
    ? (100 * delta.value) / points.value[0].value
    : null,
);
const ratio = computed(() => ratios[selectedRatio.value]);
function ratioPointsFor(index: number, list: BodyRow[]) {
  return [...list].reverse().flatMap((row) => {
    const value = ratioReading(row, ratios[index]);
    return value ? [{ date: row.day, ...value }] : [];
  });
}
const ratioPoints = computed(() =>
  ratioPointsFor(selectedRatio.value, filtered.value),
);
const ratioLatest = computed(() =>
  ratios.map((_, i) => ratioPointsFor(i, chronological.value).at(-1)),
);

async function run(action: () => Promise<void>) {
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    await action();
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not load body measurements.";
  } finally {
    busy.value = false;
  }
}
async function load() {
  const result = await apiJson<{
    fields: string[];
    notes: boolean;
    rows: BodyRow[];
  }>("/weight/body/readings");
  fields.value = result.fields;
  hasNotes.value = result.notes;
  rows.value = result.rows;
  readingsLoaded.value = true;
  if (!fields.value.includes(metric.value))
    metric.value = labels.value[0] ?? "";
}
function resetForm() {
  editing.value = undefined;
  mode.value = "quick";
  wizardStep.value = -1;
  selectedFields.value = [];
  day.value = today();
  draft.value = {};
  notes.value = "";
  pending = undefined;
}
async function startEdit(row: BodyRow) {
  mode.value = "quick";
  wizardStep.value = -1;
  selectedFields.value = [];
  editing.value = row;
  day.value = row.day;
  draft.value = Object.fromEntries(
    row.values.map(({ field, value }) => [field, value]),
  );
  notes.value = row.notes ?? "";
  await nextTick();
  formHeading.value?.focus();
}
async function save() {
  if (busy.value) return;
  const previous = editing.value;
  const values = Object.fromEntries(
    fields.value.flatMap<[string, number | null]>((name) => {
      const value = draft.value[name];
      if (value === "" || value === undefined)
        return previous && reading(previous, name) !== undefined
          ? [[name, null]]
          : [];
      return typeof value === "number" ? [[name, value]] : [];
    }),
  );
  const input = {
    day: day.value,
    values,
    ...(hasNotes.value && { notes: notes.value }),
  };
  await run(async () => {
    let entry: BodyRow;
    if (previous) {
      entry = await apiJson<BodyRow>(
        "/weight/body/readings/" + encodeURIComponent(previous.id),
        {
          method: "PATCH",
          body: JSON.stringify({ ...input, revision: previous.revision }),
        },
      );
    } else {
      const fingerprint = JSON.stringify(input);
      if (pending?.fingerprint !== fingerprint)
        pending = { fingerprint, booking: crypto.randomUUID() };
      entry = await apiJson<BodyRow>("/weight/body/readings", {
        method: "POST",
        body: JSON.stringify({ ...input, booking: pending.booking }),
      });
    }
    rows.value = [entry, ...rows.value.filter((row) => row.id !== entry.id)];
    resetForm();
    message.value = previous ? "Session updated." : "Session saved.";
  });
}
async function remove(row: BodyRow) {
  if (
    busy.value ||
    !confirm(`Delete the measurements from ${formatDay(row.day)}?`)
  )
    return;
  await run(async () => {
    await apiJson(
      "/weight/body/readings/" +
        encodeURIComponent(row.id) +
        "?revision=" +
        encodeURIComponent(row.revision),
      { method: "DELETE" },
    );
    rows.value = rows.value.filter((item) => item.id !== row.id);
    if (editing.value?.id === row.id) resetForm();
    message.value = "Session deleted.";
  });
}
const fieldLabel = (name: string) => name.replace(/ \(cm\)$/, "");
const signed = (value: number) => (value > 0 ? "+" : "") + formatValue(value);
usePageRefresh(() => {
  if (!busy.value) return run(load);
});
onMounted(() => {
  void run(load);
});
</script>

<template>
  <div class="page-body dashboard-stack body-measurements">
    <PageToolbar v-if="fields.length" title="Measurements"
      ><PeriodSelector
        v-model="range"
        label="Date range"
        :options="
          ranges.map((value) => ({
            value,
            label:
              value === 0
                ? 'All time'
                : value === 365
                  ? 'Last year'
                  : 'Last ' + value + ' days',
          }))
        "
        toolbar
    /></PageToolbar>
    <InlineNotice v-if="message">{{ message }}</InlineNotice>
    <p v-if="error" role="alert" class="weight-error">
      {{ error }}
      <button type="button" :disabled="busy" @click="run(load)">Refresh</button>
    </p>
    <LoadingSkeleton
      v-if="busy && !readingsLoaded"
      layout="form"
      label="Loading body measurements…"
    />
    <template v-if="fields.length">
      <section class="dashboard-panel dashboard-inset">
        <h2 ref="formHeading" tabindex="-1">
          {{
            editing ? "Edit measurement session" : "Log a measurement session"
          }}
        </h2>
        <div v-if="!editing" class="measurement-mode" aria-label="Measurement entry mode">
          <button type="button" :aria-pressed="mode === 'guided'" :disabled="busy" @click="startGuided">
            Guided session
          </button>
          <button type="button" :aria-pressed="mode === 'quick'" :disabled="busy" @click="mode = 'quick'">
            Quick entry
          </button>
        </div>
        <form class="body-session-form" @submit.prevent="submitForm">
          <template v-if="mode === 'guided' && !editing">
            <div class="measurement-wizard">
              <template v-if="wizardStep === -1">
                <h3 ref="stepHeading" tabindex="-1">Prepare your session</h3>
                <p class="muted">Use a flexible measuring tape and a straight measuring tool. Keep the same side, posture, landmarks and time of day between sessions.</p>
                <label>Date<DatePicker v-model="day" :max="today()" required /></label>
                <div class="measurement-mode" aria-label="Measurement presets">
                  <button type="button" @click="selectGroup(labels)">All</button>
                  <button
                    v-for="group in groups"
                    :key="group.label"
                    type="button"
                    @click="selectGroup(group.fields)"
                  >{{ group.label }}</button>
                </div>
                <fieldset class="measurement-selection">
                  <legend>Measurements ({{ wizardFields.length }})</legend>
                  <label v-for="name in labels" :key="name">
                    <input type="checkbox" v-model="selectedFields" :value="name" />
                    {{ name }}
                  </label>
                </fieldset>
                <button class="weight-primary" :disabled="busy || !wizardFields.length">Start measurements</button>
              </template>
              <template v-else-if="currentField">
                <div class="measurement-progress">
                  <small>Step {{ wizardStep + 1 }} of {{ wizardFields.length }}</small>
                  <progress :value="wizardStep" :max="wizardFields.length" aria-label="Measurement progress" />
                </div>
                <h3 ref="stepHeading" tabindex="-1">{{ currentField }}</h3>
                <MeasurementIllustration :name="fieldLabel(currentField)" />
                <p class="measurement-instruction">
                  {{ guidance[fieldLabel(currentField)] ?? 'Use the same measurement technique and unit as in previous sessions.' }}
                </p>
                <div v-if="reference.has(currentField)" class="measurement-reference">
                  Previous reading: {{ formatValue(reference.get(currentField)!) }}
                </div>
                <label>
                  {{ currentField }}
                  <input
                    :key="currentField"
                    v-model.number="draft[currentField]"
                    type="number" min="0" max="1000000" step="any" inputmode="decimal"
                  />
                </label>
                <div
                  v-if="reference.has(currentField) && validValue(draft[currentField])"
                  class="measurement-reference"
                >
                  Change: {{ signed(Number(draft[currentField]) - reference.get(currentField)!) }}
                </div>
                <div class="measurement-actions">
                  <button type="button" :disabled="busy" @click="goToStep(wizardStep - 1)">Back</button>
                  <button type="button" :disabled="busy" @click="skipCurrent">Skip</button>
                  <button class="weight-primary" :disabled="busy || !validValue(draft[currentField])">Continue</button>
                </div>
              </template>
              <template v-else>
                <h3 ref="stepHeading" tabindex="-1">Review measurements</h3>
                <p class="muted">{{ recorded.length }} measurements recorded · {{ formatDay(day) }}</p>
                <div v-for="name in reviewFields" :key="name" class="measurement-review">
                  <div>
                    <strong>{{ name }}</strong>
                    <small v-if="validValue(draft[name]) && reference.has(name)" class="muted">
                      {{ signed(Number(draft[name]) - reference.get(name)!) }} vs. previous
                    </small>
                  </div>
                  <span>{{ invalidFields.includes(name) ? "Invalid" : validValue(draft[name]) ? formatValue(Number(draft[name])) : "Skipped" }}</span>
                  <button type="button" class="weight-link" @click="reviewEdit(name)" :disabled="busy">Edit</button>
                </div>
                <label v-if="hasNotes">Notes<textarea v-model="notes" maxlength="1800" rows="2"></textarea></label>
                <div class="measurement-actions">
                  <button type="button" :disabled="busy" @click="goToStep(Math.max(-1, wizardFields.length - 1))">Back</button>
                  <button class="weight-primary" :disabled="busy || !recorded.length || !!invalidFields.length">Save session</button>
                </div>
              </template>
              <button type="button" class="weight-link" :disabled="busy" @click="mode = 'quick'">
                Switch to quick entry
              </button>
            </div>
          </template>
          <template v-else>
          <button
            v-if="reference.size"
            class="weight-link"
            type="button"
            :aria-pressed="showReferences"
            @click="showReferences = !showReferences"
          >
            {{ showReferences ? "Hide last readings" : "Show last readings" }}
          </button>
          <details
            v-for="group in groups"
            :key="group.label"
            :open="
              !!editing || group.label === 'General' || group.label === 'Torso'
            "
          >
            <summary>{{ group.label }}</summary>
            <div class="body-fields">
              <label v-if="group.label === 'General'"
                >Date<DatePicker v-model="day" :max="today()" required
              /></label>
              <label v-for="name in group.fields" :key="name">
                <span>{{ name }}</span>
                <input
                  v-model.number="draft[name]"
                  type="number"
                  min="0"
                  max="1000000"
                  step="any"
                  inputmode="decimal"
                  :placeholder="
                    showReferences && reference.has(name)
                      ? String(reference.get(name))
                      : undefined
                  "
                />
              </label>
            </div>
          </details>
          <label v-if="!groups.some((group) => group.label === 'General')"
            >Date<DatePicker v-model="day" :max="today()" required
          /></label>
          <label v-if="hasNotes"
            >Notes<textarea
              v-model="notes"
              maxlength="1800"
              rows="2"
            ></textarea>
          </label>
          <div class="actions">
            <button class="weight-primary" :disabled="busy">
              {{ editing ? "Save changes" : "Save session" }}
            </button>
            <button
              v-if="editing"
              type="button"
              :disabled="busy"
              @click="resetForm"
            >
              Cancel
            </button>
          </div>
          </template>
        </form>
        <details class="body-guidance">
          <summary>How to measure consistently</summary>
          <dl>
            <template v-for="(tip, name) in guidance" :key="name"
              ><dt>{{ name }}</dt>
              <dd><MeasurementIllustration :name="String(name)" />{{ tip }}</dd></template
            >
          </dl>
        </details>
      </section>

      <section class="dashboard-panel dashboard-inset">
        <h2>Progression</h2>
        <div class="body-fields">
          <label
            ><span id="body-metric">Measurement</span>
            <select v-model="metric" aria-labelledby="body-metric">
              <option v-for="name in labels" :key="name">{{ name }}</option>
            </select>
          </label>
        </div>
        <p v-if="latest">
          Latest <strong>{{ formatValue(latest.value) }} {{ unit }}</strong> ·
          {{ formatDay(latest.date) }}
          <span v-if="delta !== null">
            · Change in range {{ signed(delta) }} {{ unit
            }}<span v-if="percent !== null">
              ({{ signed(percent) }}%)</span
            ></span
          >
        </p>
        <TrainingChart
          v-if="points.length > 1"
          :points="points"
          :unit="unit"
          :label="metric"
        />
        <p v-else>
          {{
            points.length
              ? "Add another reading to see a trend."
              : "No readings in this range."
          }}
        </p>
      </section>

      <section class="dashboard-panel dashboard-inset">
        <h2>Calculated ratios</h2>
        <div class="body-ratio-list">
          <button
            v-for="(item, index) in ratios"
            :key="item.label"
            type="button"
            :aria-pressed="selectedRatio === index"
            @click="selectedRatio = index"
          >
            {{ item.label }} ·
            {{
              ratioLatest[index]
                ? formatValue(ratioLatest[index]!.value, 3)
                : "—"
            }}
          </button>
        </div>
        <p>
          {{ fieldLabel(ratio.a) }} ÷ {{ fieldLabel(ratio.b) }} from the same
          session<span v-if="ratioLatest[selectedRatio]">
            · {{ ratioLatest[selectedRatio]?.detail }} ·
            {{ formatDay(ratioLatest[selectedRatio]!.date) }}</span
          >.
        </p>
        <TrainingChart
          v-if="ratioPoints.length > 1"
          :points="ratioPoints"
          unit=""
          :label="ratio.label"
          :min-span="0.02"
          :digits="3"
        />
        <p v-else>
          {{
            ratioPoints.length
              ? "Record both measurements together again to see a trend."
              : "No paired readings in this range."
          }}
        </p>
      </section>

      <section class="dashboard-panel weight-history">
        <header class="dashboard-panel-header">
          <div class="dashboard-heading">
            <h2>Measurement history</h2>
            <span>{{ filtered.length }} sessions</span>
          </div>
        </header>
        <p v-if="!filtered.length" class="weight-empty-info">
          No sessions in this range.
        </p>
        <div
          v-else
          class="weight-list-scroll body-history"
          role="region"
          aria-label="Body measurement history"
          tabindex="0"
        >
          <ul>
            <li v-for="row in filtered" :key="row.id">
              <div class="weight-entry">
                <strong
                  ><time :datetime="row.day">{{
                    formatDay(row.day)
                  }}</time></strong
                >
                <div class="actions">
                  <button
                    class="weight-link"
                    type="button"
                    :disabled="busy"
                    @click="startEdit(row)"
                  >
                    Edit
                  </button>
                  <button
                    class="weight-link danger"
                    type="button"
                    :disabled="busy"
                    @click="remove(row)"
                  >
                    Delete
                  </button>
                </div>
              </div>
              <dl v-if="row.values.length" class="body-session-values">
                <div v-for="item in row.values" :key="item.field">
                  <dt>{{ item.field }}</dt>
                  <dd>{{ formatValue(item.value, 6) }}</dd>
                </div>
              </dl>
              <p v-if="row.notes" class="body-session-notes">{{ row.notes }}</p>
            </li>
          </ul>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.measurement-mode {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-block: 0.75rem;
}
.measurement-mode button[aria-pressed="true"] {
  border-color: currentColor;
  font-weight: 600;
}
.measurement-wizard {
  display: grid;
  gap: 0.85rem;
  min-width: 0;
}
.measurement-wizard h3, .measurement-wizard p {
  margin: 0;
}
.measurement-wizard label {
  display: grid;
  gap: 0.35rem;
}
.measurement-selection {
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 0.75rem;
  display: grid;
  gap: 0.6rem;
  min-width: 0;
}
.measurement-selection label {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}
.measurement-selection input[type="checkbox"] {
  width: auto;
  min-height: auto;
}
.measurement-progress {
  display: grid;
  gap: 0.4rem;
  color: var(--muted);
}
.measurement-progress progress {
  width: 100%;
  height: 0.5rem;
  accent-color: currentColor;
}
.measurement-reference {
  color: var(--muted);
  font-size: 0.9rem;
}
.measurement-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.measurement-actions .weight-primary {
  flex: 1;
}
.measurement-review {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 0.6rem;
  align-items: center;
  border-bottom: 1px solid var(--line);
  padding-block: 0.5rem;
}
.measurement-review small {
  display: block;
}
.body-guidance dd {
  display: grid;
  gap: 0.5rem;
}
</style>
