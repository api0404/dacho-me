<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import TimePicker from "../../shared/TimePicker.vue";
import MeasurementSeries from "./MeasurementSeries.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { useAccountPreference } from "../../shared/mobile/preferences";
import MeasurementOverview from "./MeasurementOverview.vue";
import MeasurementHistory from "./MeasurementHistory.vue";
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
  defaultMetric,
  latestMeasurements,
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
import { timeLabel } from "./model";

const fields = ref<string[]>([]);
const hasNotes = ref(false);
const rows = ref<BodyRow[]>([]);
const selections = useAccountPreference<Record<string, string>>(
  "body-measurements:metrics",
  {},
  (value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter(([, item]) => typeof item === "string"),
        )
      : {},
);
const sessionOpen = ref(false);
const openGroups = ref<string[]>([]);
const optionalOpen = ref(false);
const ranges = [30, 90, 180, 365, 0];
const range = useViewPreference("body-measurements:history-range", 90, ranges);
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
const showReferences = useViewPreference(
  "body-measurements:references",
  false,
  [true, false],
);
let pending: { fingerprint: string; booking: string } | undefined;

const profiles = computed(() => measurementProfiles(fields.value));
const profile = computed(
  () =>
    profiles.value.find((item) => item.id === profileId.value) ??
    profiles.value[0],
);
const groups = computed(() =>
  editing.value
    ? profiles.value.flatMap((item) => item.groups)
    : profile.value.groups,
);
const labels = computed(() => groups.value.flatMap((group) => group.fields));
const viewFields = computed(() =>
  profile.value.groups.flatMap((group) => group.fields),
);
const metricOptions = computed(() => [
  ...viewFields.value,
  ...(profileId.value === "body"
    ? ratios.map((ratio) => "ratio:" + ratio.label)
    : []),
]);
const metric = computed({
  get: () =>
    metricOptions.value.includes(selections.value[profileId.value])
      ? selections.value[profileId.value]
      : defaultMetric(viewFields.value, rows.value),
  set: (value: string) => {
    selections.value = { ...selections.value, [profileId.value]: value };
  },
});
const activeRatio = computed(() =>
  ratios.find((ratio) => "ratio:" + ratio.label === metric.value),
);
const latestValues = computed(() =>
  latestMeasurements(viewFields.value, chronological.value),
);
const hasDraft = computed(
  () =>
    !!editing.value ||
    !!notes.value ||
    !!time.value ||
    Object.values(draft.value).some(
      (value) => value !== "" && value !== undefined,
    ),
);
function closeSession() {
  if (
    busy.value ||
    (hasDraft.value && !confirm("Discard the current measurement draft?"))
  )
    return;
  resetForm();
}
function beginSession(entryMode: "guided" | "quick") {
  resetForm();
  sessionOpen.value = true;
  if (entryMode === "guided") startGuided();
  if (profileId.value === "vitals")
    openGroups.value = profile.value.groups.map((group) => group.label);
  void nextTick(() => formHeading.value?.focus());
}
function toggleGroup(label: string, event: Event) {
  const open = (event.target as HTMLDetailsElement).open;
  if (open !== openGroups.value.includes(label)) {
    openGroups.value = open
      ? [...openGroups.value, label]
      : openGroups.value.filter((value) => value !== label);
  }
}
const mode = ref<"quick" | "guided">("quick");
const wizardStep = ref(-1);
const selectedFields = ref<string[]>([]);
const wizardSteps = computed(() =>
  profileSteps(profile.value, selectedFields.value),
);
const currentStep = computed(() => wizardSteps.value[wizardStep.value]);
const validValue = (value: unknown, name: string) =>
  validMeasurement(name, value);
const isVital = (name: string) =>
  (vitalFields as readonly string[]).includes(name);
const recorded = computed(() =>
  labels.value.filter((name) => validValue(draft.value[name], name)),
);
const invalidFields = computed(() =>
  labels.value.filter((name) => {
    const value = draft.value[name];
    return value !== undefined && value !== "" && !validValue(value, name);
  }),
);
const pairError = computed(() => pressureError(draft.value));
const stepValid = computed(() => {
  const step = currentStep.value;
  return (
    !!step &&
    step.required.every((name) => validValue(draft.value[name], name)) &&
    !invalidFields.value.some((name) => step.fields.includes(name)) &&
    (step.id !== "blood-pressure" || !pairError.value)
  );
});
const reviewFields = computed(() =>
  labels.value.filter(
    (name) =>
      selectedFields.value.includes(name) ||
      recorded.value.includes(name) ||
      invalidFields.value.includes(name),
  ),
);
function changeProfile(id: string) {
  if (id === profileId.value) return;
  if (hasDraft.value && !confirm("Discard the current measurement draft?"))
    return;
  resetForm();
  profileId.value = id;
}
function selectField(name: string, checked: boolean) {
  const pair = vitalFields.slice(0, 2) as readonly string[];
  const names = pair.includes(name) ? pair : [name];
  selectedFields.value = checked
    ? [...new Set([...selectedFields.value, ...names])]
    : selectedFields.value.filter((field) => !names.includes(field));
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
  void goToStep(
    wizardSteps.value.findIndex((step) => step.fields.includes(name)),
  );
}
function skipCurrent() {
  for (const field of currentStep.value?.fields ?? [])
    delete draft.value[field];
  void goToStep(wizardStep.value + 1);
}
function submitForm() {
  if (mode.value === "quick") return save();
  if (wizardStep.value === wizardSteps.value.length) {
    if (
      recorded.value.length &&
      !invalidFields.value.length &&
      !pairError.value
    )
      return save();
    return;
  }
  if (wizardStep.value === -1 && wizardSteps.value.length) return goToStep(0);
  if (stepValid.value) return goToStep(wizardStep.value + 1);
}
const unit = computed(() =>
  activeRatio.value
    ? ""
    : (fieldUnits.value[metric.value] ?? fieldUnit(metric.value)),
);
const chronological = computed(() =>
  [...rows.value].sort(
    (a, b) =>
      b.day.localeCompare(a.day) ||
      (b.measuredAt ?? b.day).localeCompare(a.measuredAt ?? a.day) ||
      (b.recordedAt ?? "").localeCompare(a.recordedAt ?? ""),
  ),
);
const filtered = computed(() =>
  chronological.value.filter(
    (row) =>
      (!range.value || row.day >= periodStart(range.value)) &&
      row.values.some(({ field }) => viewFields.value.includes(field)),
  ),
);
const pressures = computed(() => pressureReadings(filtered.value));
const allPressures = computed(() => pressureReadings(rows.value));
const lastPressure = computed(() => allPressures.value.at(-1));
const averages = computed(() =>
  [7, 30].map((days) => ({
    days,
    value: pressureAverage(allPressures.value, periodStart(days)),
  })),
);
const readingTime = (row: BodyRow) => row.time ?? "";
const reference = computed(() => {
  const latest = new Map<string, number>();
  for (const row of chronological.value)
    for (const { field, value } of row.values)
      if (!latest.has(field)) latest.set(field, value);
  return latest;
});
function pointsFor(list: BodyRow[]) {
  return [...list].reverse().flatMap((row) => {
    const value = activeRatio.value
      ? ratioReading(row, activeRatio.value)?.value
      : reading(row, metric.value);
    return value !== undefined
      ? [{ date: row.day, value, detail: row.time ?? "" }]
      : [];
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
function ratioPointsFor(index: number, list: BodyRow[]) {
  return [...list].reverse().flatMap((row) => {
    const value = ratioReading(row, ratios[index]);
    return value ? [{ date: row.day, ...value }] : [];
  });
}
const selectedRatioDetail = computed(() =>
  activeRatio.value
    ? [...chronological.value].find((row) =>
        ratioReading(row, activeRatio.value!),
      )
    : undefined,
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
  const version = refresh.freshness.capture();
  const result = await apiJson<{
    fields: string[];
    fieldDefinitions?: { name: string; unit: string }[];
    notes: boolean;
    rows: BodyRow[];
  }>("/weight/body/readings");
  fields.value = result.fields;
  fieldUnits.value = Object.fromEntries(
    (result.fieldDefinitions ?? []).map(({ name, unit }) => [name, unit]),
  );
  hasNotes.value = result.notes;
  rows.value = result.rows;
  readingsLoaded.value = true;
  if (!profiles.value.some((item) => item.id === profileId.value))
    profileId.value = "body";
  refresh.freshness.markFresh(version);
}
function resetForm() {
  editing.value = undefined;
  sessionOpen.value = false;
  openGroups.value = [];
  optionalOpen.value = false;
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
  resetForm();
  sessionOpen.value = true;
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
  openGroups.value = groups.value
    .filter((group) =>
      group.fields.some((field) => draft.value[field] !== undefined),
    )
    .map((group) => group.label);
  optionalOpen.value = !!notes.value || !!time.value;
  await nextTick();
  formHeading.value?.focus();
}
async function save() {
  if (busy.value) return;
  const previous = editing.value;
  if (pairError.value || invalidFields.value.length || !recorded.value.length) {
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
    ...(previous &&
    previous.day === day.value &&
    readingTime(previous) === time.value
      ? {}
      : { time: time.value }),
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
const refresh = useRecordRefresh({
  domains: ["weight"],
  isActive: () => true,
  canRefresh: () => !busy.value && !sessionOpen.value,
  load: () => run(load),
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
      <div
        v-if="profiles.length > 1 && !sessionOpen"
        class="measurement-mode"
        aria-label="Measurement profiles"
      >
        <button
          v-for="item in profiles"
          :key="item.id"
          type="button"
          :disabled="busy || !!editing"
          :aria-pressed="profileId === item.id"
          @click="changeProfile(item.id)"
        >
          {{ item.label }}
        </button>
      </div>
      <section v-if="sessionOpen" class="dashboard-panel dashboard-inset">
        <div class="measurement-session-heading">
          <h2 ref="formHeading" tabindex="-1">
            {{
              editing ? "Edit measurement session" : "Log a measurement session"
            }}
          </h2>
          <button type="button" :disabled="busy" @click="closeSession">
            Cancel
          </button>
        </div>
        <div
          v-if="!editing"
          class="measurement-mode"
          aria-label="Measurement entry mode"
        >
          <button
            type="button"
            :aria-pressed="mode === 'guided'"
            :disabled="busy"
            @click="startGuided"
          >
            Guided session
          </button>
          <button
            type="button"
            :aria-pressed="mode === 'quick'"
            :disabled="busy"
            @click="mode = 'quick'"
          >
            Quick entry
          </button>
        </div>
        <form class="body-session-form" @submit.prevent="submitForm">
          <template v-if="mode === 'guided' && !editing">
            <div class="measurement-wizard">
              <template v-if="wizardStep === -1">
                <h3 ref="stepHeading" tabindex="-1">Prepare your session</h3>
                <p class="muted">{{ profile.preparation }}</p>
                <label
                  >Date<DatePicker v-model="day" :max="today()" required
                /></label>
                <label
                  >{{ timeLabel(day, today()) }}<TimePicker v-model="time"
                /></label>
                <div class="measurement-mode" aria-label="Measurement presets">
                  <button type="button" @click="selectGroup(labels)">
                    All
                  </button>
                  <button
                    v-for="group in groups"
                    :key="group.label"
                    type="button"
                    @click="selectGroup(group.fields)"
                  >
                    {{ group.label }}
                  </button>
                </div>
                <fieldset class="measurement-selection">
                  <legend>Measurements ({{ selectedFields.length }})</legend>
                  <label v-for="name in labels" :key="name">
                    <input
                      type="checkbox"
                      :checked="selectedFields.includes(name)"
                      @change="
                        selectField(
                          name,
                          ($event.target as HTMLInputElement).checked,
                        )
                      "
                    />
                    {{ name }}
                  </label>
                </fieldset>
                <button
                  class="weight-primary"
                  :disabled="busy || !wizardSteps.length"
                >
                  Start measurements
                </button>
              </template>
              <template v-else-if="currentStep">
                <div class="measurement-progress">
                  <small
                    >Step {{ wizardStep + 1 }} of
                    {{ wizardSteps.length }}</small
                  >
                  <progress
                    :value="wizardStep"
                    :max="wizardSteps.length"
                    aria-label="Measurement progress"
                  />
                </div>
                <h3 ref="stepHeading" tabindex="-1">{{ currentStep.title }}</h3>
                <MeasurementIllustration
                  v-if="currentStep.illustration"
                  :name="currentStep.illustration"
                />
                <p class="measurement-instruction">
                  {{
                    currentStep.instruction ??
                    "Use the same measurement technique and unit as in previous sessions."
                  }}
                </p>
                <div
                  v-for="name in currentStep.fields"
                  :key="name"
                  class="measurement-wizard"
                >
                  <div v-if="reference.has(name)" class="measurement-reference">
                    Previous reading: {{ formatValue(reference.get(name)!) }}
                  </div>
                  <label>
                    {{ name }}
                    <input
                      v-model.number="draft[name]"
                      type="number"
                      min="0"
                      max="1000000"
                      :step="isVital(name) ? 1 : 'any'"
                      inputmode="decimal"
                    />
                  </label>
                  <small
                    v-if="!currentStep.required.includes(name)"
                    class="muted"
                    >Optional</small
                  >
                  <div
                    v-if="reference.has(name) && validValue(draft[name], name)"
                    class="measurement-reference"
                  >
                    Change:
                    {{ signed(Number(draft[name]) - reference.get(name)!) }}
                  </div>
                </div>
                <p
                  v-if="currentStep.id === 'blood-pressure' && pairError"
                  class="muted"
                >
                  {{ pairError }}
                </p>
                <div class="measurement-actions">
                  <button
                    type="button"
                    :disabled="busy"
                    @click="goToStep(wizardStep - 1)"
                  >
                    Back
                  </button>
                  <button type="button" :disabled="busy" @click="skipCurrent">
                    Skip
                  </button>
                  <button class="weight-primary" :disabled="busy || !stepValid">
                    Continue
                  </button>
                </div>
              </template>
              <template v-else>
                <h3 ref="stepHeading" tabindex="-1">Review measurements</h3>
                <p class="muted">
                  {{ recorded.length }} measurements recorded ·
                  {{ formatDay(day) }}
                </p>
                <div
                  v-for="name in reviewFields"
                  :key="name"
                  class="measurement-review"
                >
                  <div>
                    <strong>{{ name }}</strong>
                    <small
                      v-if="
                        validValue(draft[name], name) && reference.has(name)
                      "
                      class="muted"
                    >
                      {{ signed(Number(draft[name]) - reference.get(name)!) }}
                      vs. previous
                    </small>
                  </div>
                  <span>{{
                    invalidFields.includes(name)
                      ? "Invalid"
                      : validValue(draft[name], name)
                        ? formatValue(Number(draft[name]))
                        : "Skipped"
                  }}</span>
                  <button
                    type="button"
                    class="weight-link"
                    @click="reviewEdit(name)"
                    :disabled="busy"
                  >
                    Edit
                  </button>
                </div>
                <label v-if="hasNotes"
                  >Notes<textarea
                    v-model="notes"
                    maxlength="1800"
                    rows="2"
                  ></textarea>
                </label>
                <div class="measurement-actions">
                  <button
                    type="button"
                    :disabled="busy"
                    @click="goToStep(Math.max(-1, wizardSteps.length - 1))"
                  >
                    Back
                  </button>
                  <button
                    class="weight-primary"
                    :disabled="
                      busy ||
                      !recorded.length ||
                      !!invalidFields.length ||
                      !!pairError
                    "
                  >
                    Save session
                  </button>
                </div>
              </template>
              <button
                type="button"
                class="weight-link"
                :disabled="busy"
                @click="mode = 'quick'"
              >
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
            <label
              >Date<DatePicker v-model="day" :max="today()" required
            /></label>
            <details
              v-for="group in groups"
              :key="group.label"
              :open="openGroups.includes(group.label)"
              @toggle="toggleGroup(group.label, $event)"
            >
              <summary>{{ group.label }}</summary>
              <div class="body-fields">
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
            <details
              :open="optionalOpen"
              @toggle="
                optionalOpen = ($event.target as HTMLDetailsElement).open
              "
            >
              <summary>Optional details</summary>
              <label
                >{{ editing ? "Time" : timeLabel(day, today())
                }}<TimePicker v-model="time"
              /></label>
              <label v-if="hasNotes"
                >Notes<textarea v-model="notes" maxlength="1800" rows="2" />
              </label>
            </details>
            <p v-if="pairError" class="muted">{{ pairError }}</p>
            <div class="actions">
              <button
                class="weight-primary"
                :disabled="
                  busy ||
                  !recorded.length ||
                  !!pairError ||
                  !!invalidFields.length
                "
              >
                {{ editing ? "Save changes" : "Save session" }}
              </button>
              <button
                v-if="editing"
                type="button"
                :disabled="busy"
                @click="closeSession"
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
              <dd>
                <MeasurementIllustration
                  v-if="step.illustration"
                  :name="step.illustration"
                />{{
                  step.instruction ?? "Use a consistent measurement technique."
                }}
              </dd></template
            >
          </dl>
        </details>
      </section>

      <template v-else>
        <MeasurementOverview
          v-if="profileId === 'body'"
          :values="latestValues"
          :ratios="
            ratios.map((ratio, index) => ({
              label: ratio.label,
              reading: ratioLatest[index],
            }))
          "
          :last-session="
            chronological.find((row) =>
              row.values.some((value) => viewFields.includes(value.field)),
            )?.day
          "
          :metric="metric"
          @select="metric = $event"
          @start="beginSession"
        />
        <section
          v-if="profileId === 'renpho'"
          class="dashboard-panel dashboard-inset"
        >
          <div class="measurement-session-heading">
            <h2>Body composition</h2>
            <a href="/more?settings=renpho">RENPHO settings</a>
          </div>
          <p class="muted">
            Scale-derived estimates. Compare readings taken under similar
            conditions; these are not direct measurements of fat or muscle mass.
          </p>
          <dl class="body-fields vital-summary">
            <div v-for="item in latestValues" :key="item.field">
              <dt>{{ fieldLabel(item.field).replace(/^RENPHO /, "") }}</dt>
              <dd v-if="item.latest">
                {{ formatValue(item.latest.value, 2) }}
                {{ fieldUnits[item.field] ?? fieldUnit(item.field) }}
              </dd>
              <dd v-else>—</dd>
            </div>
          </dl>
        </section>
        <section
          v-if="profileId === 'vitals'"
          class="dashboard-panel dashboard-inset"
        >
          <div class="measurement-session-heading">
            <h2>Vitals overview</h2>
            <div class="actions">
              <button
                class="weight-primary"
                type="button"
                @click="beginSession('quick')"
              >
                Log reading
              </button>
              <button type="button" @click="beginSession('guided')">
                Guided session
              </button>
            </div>
          </div>
          <h2>Blood pressure</h2>
          <template v-if="lastPressure">
            <dl class="body-fields vital-summary">
              <div>
                <dt>Latest reading</dt>
                <dd>
                  {{ lastPressure.systolic }}/{{ lastPressure.diastolic }} mmHg
                </dd>
              </div>
              <div>
                <dt>Pulse pressure</dt>
                <dd>
                  {{ lastPressure.systolic - lastPressure.diastolic }} mmHg
                </dd>
              </div>
              <div v-for="average in averages" :key="average.days">
                <dt>{{ average.days }}-day average</dt>
                <dd v-if="average.value && average.value.count > 1">
                  {{ formatValue(average.value.systolic, 1) }}/{{
                    formatValue(average.value.diastolic, 1)
                  }}
                  mmHg
                </dd>
                <dd v-else>—</dd>
                <small v-if="average.value" class="muted"
                  >{{ average.value.count }}
                  {{ average.value.count === 1 ? "reading" : "readings" }} · all
                  contexts</small
                >
              </div>
            </dl>
            <MeasurementSeries
              v-if="pressures.length"
              :series="[
                {
                  label: 'Systolic',
                  points: pressures.map((p) => ({
                    date: p.date,
                    value: p.systolic,
                  })),
                },
                {
                  label: 'Diastolic',
                  points: pressures.map((p) => ({
                    date: p.date,
                    value: p.diastolic,
                  })),
                },
              ]"
              unit="mmHg"
            />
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
                <option v-for="name in metricOptions" :key="name" :value="name">
                  {{ name.replace(/^ratio:/, "") }}
                </option>
              </select>
            </label>
          </div>
          <p v-if="latest">
            Latest
            <strong
              >{{ formatValue(latest.value, activeRatio ? 3 : 2) }}
              {{ unit }}</strong
            >
            ·
            {{ formatDay(latest.date.slice(0, 10)) }}
            <span v-if="delta !== null">
              · Change in range {{ signed(delta) }} {{ unit
              }}<span v-if="percent !== null">
                ({{ signed(percent) }}%)</span
              ></span
            >
          </p>
          <p v-if="activeRatio && selectedRatioDetail" class="muted">
            {{ ratioReading(selectedRatioDetail, activeRatio)?.detail }} · same
            session
          </p>
          <TrainingChart
            v-if="points.length > 0"
            :points="points"
            :unit="unit"
            :label="activeRatio?.label ?? metric"
            :min-span="activeRatio ? 0.02 : undefined"
            :digits="activeRatio ? 3 : undefined"
          />
          <p v-if="points.length < 2">
            {{
              points.length
                ? "Add another reading to see a trend."
                : "No readings in this range."
            }}
          </p>
        </section>

        <MeasurementHistory
          :rows="filtered"
          :fields="viewFields"
          :busy="busy"
          @edit="startEdit"
          @remove="remove"
        />
      </template>
    </template>
  </div>
</template>

<style scoped>
.measurement-session-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.measurement-session-heading h2 {
  margin: 0;
}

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
.measurement-wizard h3,
.measurement-wizard p {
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
.vital-summary {
  margin-block: 0.75rem;
}
.vital-summary dt {
  color: var(--muted);
  font-size: 0.85rem;
}
.vital-summary dd {
  margin: 0.25rem 0;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
