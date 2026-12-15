<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import TimePicker from "../../shared/TimePicker.vue";
import MeasurementSeries from "./MeasurementSeries.vue";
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
  measurementProfiles,
  profileSteps,
  validMeasurement,
  fieldUnit,
  fieldLabel,
  vitalFields,
  pressureError,
  pressureReadings,
  pressureAverage,
  formatValue,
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
const time = ref("");
const fieldUnits = ref<Record<string, string>>({});
const profileId = ref("body");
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

const profiles = computed(() => measurementProfiles(fields.value));
const profile = computed(() => profiles.value.find(item => item.id === profileId.value) ?? profiles.value[0]);
const groups = computed(() => editing.value ? profiles.value.flatMap(item => item.groups) : profile.value.groups);
const labels = computed(() => groups.value.flatMap(group => group.fields));
const mode = ref<"quick" | "guided">("quick");
const wizardStep = ref(-1);
const selectedFields = ref<string[]>([]);
const wizardSteps = computed(() => profileSteps(profile.value, selectedFields.value));
const currentStep = computed(() => wizardSteps.value[wizardStep.value]);
const validValue = (value: unknown, name: string) => validMeasurement(name, value);
const isVital = (name: string) => (vitalFields as readonly string[]).includes(name);
const recorded = computed(() => labels.value.filter(name => validValue(draft.value[name], name)));
const invalidFields = computed(() => labels.value.filter(name => {
  const value = draft.value[name];
  return value !== undefined && value !== "" && !validValue(value, name);
}));
const pairError = computed(() => pressureError(draft.value));
const stepValid = computed(() => {
  const step = currentStep.value;
  return !!step && step.required.every(name => validValue(draft.value[name], name))
    && !invalidFields.value.some(name => step.fields.includes(name))
    && (step.id !== "blood-pressure" || !pairError.value);
});
const reviewFields = computed(() => labels.value.filter(name =>
  selectedFields.value.includes(name) || recorded.value.includes(name) || invalidFields.value.includes(name),
));
function changeProfile(id: string) {
  if (id === profileId.value) return;
  if (Object.values(draft.value).some(value => value !== "" && value !== undefined) &&
      !confirm("Discard the current measurement draft?")) return;
  resetForm();
  profileId.value = id;
  metric.value = labels.value[0] ?? "";
}
function selectField(name: string, checked: boolean) {
  const pair = vitalFields.slice(0, 2) as readonly string[];
  const names = pair.includes(name) ? pair : [name];
  selectedFields.value = checked
    ? [...new Set([...selectedFields.value, ...names])]
    : selectedFields.value.filter(field => !names.includes(field));
}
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
  selectField(name, true);
  void goToStep(wizardSteps.value.findIndex(step => step.fields.includes(name)));
}
function skipCurrent() {
  for (const field of currentStep.value?.fields ?? []) delete draft.value[field];
  void goToStep(wizardStep.value + 1);
}
function submitForm() {
  if (mode.value === "quick") return save();
  if (wizardStep.value === wizardSteps.value.length) {
    if (recorded.value.length && !invalidFields.value.length && !pairError.value) return save();
    return;
  }
  if (wizardStep.value === -1 && wizardSteps.value.length)
    return goToStep(0);
  if (stepValid.value)
    return goToStep(wizardStep.value + 1);
}
const unit = computed(() => fieldUnits.value[metric.value] ?? fieldUnit(metric.value));
const chronological = computed(() =>
  [...rows.value].sort((a, b) => b.day.localeCompare(a.day) || (b.measuredAt ?? b.day).localeCompare(a.measuredAt ?? a.day) || (b.recordedAt ?? "").localeCompare(a.recordedAt ?? "")),
);
const filtered = computed(() => chronological.value.filter(row =>
  (!range.value || row.day >= periodStart(range.value)) && row.values.some(({ field }) => labels.value.includes(field)),
));
const pressures = computed(() => pressureReadings(filtered.value));
const allPressures = computed(() => pressureReadings(rows.value));
const lastPressure = computed(() => allPressures.value.at(-1));
const averages = computed(() => [7, 30].map(days => ({ days, value: pressureAverage(allPressures.value, periodStart(days)) })));
const readingTime = (row: BodyRow) => row.measuredAt && row.measuredAt.includes("T") ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Vienna", hourCycle: "h23" }).format(new Date(row.measuredAt)) : "";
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
    return value !== undefined ? [{ date: row.measuredAt ?? row.day, value, detail: "" }] : [];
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
    fieldDefinitions?: { name: string; unit: string }[];
    notes: boolean;
    rows: BodyRow[];
  }>("/weight/body/readings");
  fields.value = result.fields;
  fieldUnits.value = Object.fromEntries((result.fieldDefinitions ?? []).map(({ name, unit }) => [name, unit]));
  hasNotes.value = result.notes;
  rows.value = result.rows;
  readingsLoaded.value = true;
  if (!profiles.value.some(item => item.id === profileId.value)) profileId.value = "body";
  if (!labels.value.includes(metric.value))
    metric.value = labels.value[0] ?? "";
}
function resetForm() {
  editing.value = undefined;
  mode.value = "quick";
  wizardStep.value = -1;
  selectedFields.value = [];
  day.value = today();
  time.value = "";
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
  time.value = readingTime(row);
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
  if (pairError.value || invalidFields.value.length || (!previous && !recorded.value.length)) {
    error.value = pairError.value || "Supply at least one valid measurement.";
    return;
  }
  const values = Object.fromEntries(
    labels.value.flatMap<[string, number | null]>((name) => {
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
    time: time.value,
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
      <div v-if="profiles.length > 1" class="measurement-mode" aria-label="Measurement profiles">
        <button v-for="item in profiles" :key="item.id" type="button" :disabled="busy || !!editing" :aria-pressed="profileId === item.id" @click="changeProfile(item.id)">{{ item.label }}</button>
      </div>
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
                <p class="muted">{{ profile.preparation }}</p>
                <label>Date<DatePicker v-model="day" :max="today()" required /></label>
                <label>Time (optional)<TimePicker v-model="time" /></label>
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
                  <legend>Measurements ({{ selectedFields.length }})</legend>
                  <label v-for="name in labels" :key="name">
                    <input type="checkbox" :checked="selectedFields.includes(name)" @change="selectField(name, ($event.target as HTMLInputElement).checked)" />
                    {{ name }}
                  </label>
                </fieldset>
                <button class="weight-primary" :disabled="busy || !wizardSteps.length">Start measurements</button>
              </template>
              <template v-else-if="currentStep">
                <div class="measurement-progress">
                  <small>Step {{ wizardStep + 1 }} of {{ wizardSteps.length }}</small>
                  <progress :value="wizardStep" :max="wizardSteps.length" aria-label="Measurement progress" />
                </div>
                <h3 ref="stepHeading" tabindex="-1">{{ currentStep.title }}</h3>
                <MeasurementIllustration v-if="currentStep.illustration" :name="currentStep.illustration" />
                <p class="measurement-instruction">
                  {{ currentStep.instruction ?? 'Use the same measurement technique and unit as in previous sessions.' }}
                </p>
                <div v-for="name in currentStep.fields" :key="name" class="measurement-wizard">
                  <div v-if="reference.has(name)" class="measurement-reference">
                    Previous reading: {{ formatValue(reference.get(name)!) }}
                  </div>
                  <label>
                    {{ name }}
                    <input v-model.number="draft[name]" type="number" min="0" max="1000000"
                      :step="isVital(name) ? 1 : 'any'" inputmode="decimal" />
                  </label>
                  <small v-if="!currentStep.required.includes(name)" class="muted">Optional</small>
                  <div v-if="reference.has(name) && validValue(draft[name], name)" class="measurement-reference">
                    Change: {{ signed(Number(draft[name]) - reference.get(name)!) }}
                  </div>
                </div>
                <p v-if="currentStep.id === 'blood-pressure' && pairError" class="muted">{{ pairError }}</p>
                <div class="measurement-actions">
                  <button type="button" :disabled="busy" @click="goToStep(wizardStep - 1)">Back</button>
                  <button type="button" :disabled="busy" @click="skipCurrent">Skip</button>
                  <button class="weight-primary" :disabled="busy || !stepValid">Continue</button>
                </div>
              </template>
              <template v-else>
                <h3 ref="stepHeading" tabindex="-1">Review measurements</h3>
                <p class="muted">{{ recorded.length }} measurements recorded · {{ formatDay(day) }}</p>
                <div v-for="name in reviewFields" :key="name" class="measurement-review">
                  <div>
                    <strong>{{ name }}</strong>
                    <small v-if="validValue(draft[name], name) && reference.has(name)" class="muted">
                      {{ signed(Number(draft[name]) - reference.get(name)!) }} vs. previous
                    </small>
                  </div>
                  <span>{{ invalidFields.includes(name) ? "Invalid" : validValue(draft[name], name) ? formatValue(Number(draft[name])) : "Skipped" }}</span>
                  <button type="button" class="weight-link" @click="reviewEdit(name)" :disabled="busy">Edit</button>
                </div>
                <label v-if="hasNotes">Notes<textarea v-model="notes" maxlength="1800" rows="2"></textarea></label>
                <div class="measurement-actions">
                  <button type="button" :disabled="busy" @click="goToStep(Math.max(-1, wizardSteps.length - 1))">Back</button>
                  <button class="weight-primary" :disabled="busy || !recorded.length || !!invalidFields.length || !!pairError">Save session</button>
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
              !!editing || group.label === 'General' || group.label === 'Torso' || profileId === 'vitals'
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
                  :step="isVital(name) ? 1 : 'any'"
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
          <label>Time (optional)<TimePicker v-model="time" /></label>
          <p v-if="pairError" class="muted">{{ pairError }}</p>
          <label v-if="hasNotes"
            >Notes<textarea
              v-model="notes"
              maxlength="1800"
              rows="2"
            ></textarea>
          </label>
          <div class="actions">
            <button class="weight-primary" :disabled="busy || !!pairError || !!invalidFields.length">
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
            <template v-for="step in profile.steps" :key="step.id"
              ><dt>{{ step.title }}</dt>
              <dd><MeasurementIllustration v-if="step.illustration" :name="step.illustration" />{{ step.instruction ?? "Use a consistent measurement technique." }}</dd></template
            >
          </dl>
        </details>
      </section>

      <section v-if="profileId === 'vitals'" class="dashboard-panel dashboard-inset">
        <h2>Blood pressure</h2>
        <template v-if="lastPressure">
          <dl class="body-fields vital-summary">
            <div><dt>Latest reading</dt><dd>{{ lastPressure.systolic }}/{{ lastPressure.diastolic }} mmHg</dd></div>
            <div><dt>Pulse pressure</dt><dd>{{ lastPressure.systolic - lastPressure.diastolic }} mmHg</dd></div>
            <div v-for="average in averages" :key="average.days">
              <dt>{{ average.days }}-day average</dt>
              <dd v-if="average.value">{{ formatValue(average.value.systolic, 1) }}/{{ formatValue(average.value.diastolic, 1) }} mmHg</dd>
              <dd v-else>—</dd>
              <small v-if="average.value" class="muted">{{ average.value.count }} readings · all contexts</small>
            </div>
          </dl>
          <MeasurementSeries v-if="pressures.length" :series="[
            { label: 'Systolic', points: pressures.map(p => ({ date: p.date, value: p.systolic })) },
            { label: 'Diastolic', points: pressures.map(p => ({ date: p.date, value: p.diastolic })) },
          ]" unit="mmHg" />
          <p v-else>No readings in this range.</p>
        </template>
        <p v-else>No paired blood pressure readings yet.</p>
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
          {{ formatDay(latest.date.slice(0,10)) }}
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

      <section v-if="profileId === 'body'" class="dashboard-panel dashboard-inset">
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
                  }}</time><small v-if="readingTime(row)" class="muted"> · {{ readingTime(row) }}</small></strong>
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
                <div v-for="item in row.values.filter(({ field }) => labels.includes(field))" :key="item.field">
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
  border-color: var(--accent-border);
  background: var(--accent-surface);
  color: var(--accent);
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
  accent-color: var(--accent);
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
.vital-summary { margin-block: 0.75rem; }
.vital-summary dt { color: var(--muted); font-size: 0.85rem; }
.vital-summary dd { margin: 0.25rem 0; font-weight: 600; font-variant-numeric: tabular-nums; }
</style>
