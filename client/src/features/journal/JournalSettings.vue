<script setup lang="ts">
import { computed, ref } from "vue";
import { apiJson } from "../../shared/api";
import TimePicker from "../../shared/TimePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import {
  kinds,
  names,
  timezone,
  type Metric,
  type Rule,
  type Default,
  type Kind,
} from "./model";
const props = defineProps<{
  metrics: Metric[];
  rules: Rule[];
  defaults: Default[];
}>();
const emit = defineEmits<{ changed: [] }>();
const metricDraft = ref<
  Omit<Metric, "id" | "revision"> & { id?: string; revision?: string }
>();
const ruleDraft = ref<
  Omit<Rule, "id" | "revision"> & { id?: string; revision?: string }
>();
const context = ref<Kind | "standalone">("workout"),
  modes = ref<Record<string, string>>({});
const active = computed(() => props.metrics.filter((m) => !m.archived));
const busy = ref(false),
  error = ref("");
const pending = ref<{ signature: string; requestId: string }>();
function newMetric() {
  metricDraft.value = {
    name: "",
    meaning: "",
    unit: "rating",
    minimum: 1,
    maximum: 5,
    step: 1,
    lowAnchor: "Very low",
    highAnchor: "Very high",
    archived: false,
  };
}
function newRule() {
  ruleDraft.value = {
    label: "",
    prompt: "",
    trigger: "weekly",
    timezone: timezone(),
    localTime: "20:00",
    weekdays: [7],
    metricIds: [],
    enabled: true,
  };
}
async function save(path: string, payload: unknown, method = "POST") {
  const signature = JSON.stringify([path, payload]);
  if (pending.value?.signature !== signature)
    pending.value = { signature, requestId: crypto.randomUUID() };
  busy.value = true;
  error.value = "";
  try {
    await apiJson(path, {
      method,
      body: JSON.stringify({
        ...(payload as object),
        requestId: pending.value.requestId,
      }),
    });
    pending.value = undefined;
    emit("changed");
    return true;
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not save settings.";
    return false;
  } finally {
    busy.value = false;
  }
}
async function saveMetric() {
  if (metricDraft.value && (await save("/journal/metrics", metricDraft.value)))
    metricDraft.value = undefined;
}
async function saveRule() {
  if (ruleDraft.value && (await save("/journal/rules", ruleDraft.value)))
    ruleDraft.value = undefined;
}
function loadDefaults() {
  modes.value = Object.fromEntries(
    props.defaults
      .filter((d) => d.kind === context.value)
      .map((d) => [d.metricId, d.mode]),
  );
}
loadDefaults();
async function saveDefaults() {
  await save(
    "/journal/defaults",
    {
      kind: context.value,
      items: Object.entries(modes.value)
        .filter(([, mode]) => mode === "automatic" || mode === "suggested")
        .map(([metricId, mode]) => ({ metricId, mode })),
    },
    "PUT",
  );
}
</script>
<template>
  <div class="journal-section">
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <section class="dashboard-panel dashboard-inset journal-section">
      <header class="journal-toolbar">
        <h2>Metric definitions</h2>
        <button type="button" @click="newMetric">New metric</button>
      </header>
      <p class="muted">
        Changing meaning, range or anchors requires a new definition. Historical
        ratings retain their original scale.
      </p>
      <article v-for="m in metrics" :key="m.id" class="journal-row">
        <div>
          <strong>{{ m.name }} {{ m.archived ? "(Archived)" : "" }}</strong>
          <p>
            {{ m.minimum }}–{{ m.maximum }} {{ m.unit
            }}<template v-if="m.lowAnchor || m.highAnchor">
              · {{ m.lowAnchor || "—" }} / {{ m.highAnchor || "—" }}</template
            >
          </p>
        </div>
        <button type="button" @click="metricDraft = { ...m }">Edit</button>
      </article>
      <form
        v-if="metricDraft"
        class="journal-section"
        @submit.prevent="saveMetric"
      >
        <label
          >Name<input v-model="metricDraft.name" required maxlength="100"
        /></label>
        <label
          >Meaning<input
            v-model="metricDraft.meaning"
            :disabled="!!metricDraft.id"
            maxlength="500"
        /></label>
        <div class="journal-grid">
          <label
            >Unit<input v-model="metricDraft.unit" :disabled="!!metricDraft.id"
          /></label>
          <label
            >Minimum<input
              v-model.number="metricDraft.minimum"
              type="number"
              step="any"
              :disabled="!!metricDraft.id"
          /></label>
          <label
            >Maximum<input
              v-model.number="metricDraft.maximum"
              type="number"
              step="any"
              :disabled="!!metricDraft.id"
          /></label>
          <label
            >Increment<input
              v-model.number="metricDraft.step"
              type="number"
              step="any"
              :disabled="!!metricDraft.id"
          /></label>
          <label
            >Low anchor<input
              v-model="metricDraft.lowAnchor"
              :disabled="!!metricDraft.id"
          /></label>
          <label
            >High anchor<input
              v-model="metricDraft.highAnchor"
              :disabled="!!metricDraft.id"
          /></label>
        </div>
        <label class="journal-check"
          ><input v-model="metricDraft.archived" type="checkbox" />
          Archived</label
        >
        <div class="journal-toolbar">
          <button type="submit" :disabled="busy">Save metric</button
          ><button type="button" @click="metricDraft = undefined">
            Cancel
          </button>
        </div>
      </form>
    </section>
    <section class="dashboard-panel dashboard-inset journal-section">
      <h2>Contextual defaults</h2>
      <label
        >Reference kind<select v-model="context" @change="loadDefaults">
          <option value="standalone">Standalone</option>
          <option v-for="k in kinds" :key="k" :value="k">{{ names[k] }}</option>
        </select></label
      >
      <label v-for="m in active" :key="m.id"
        >{{ m.name
        }}<select v-model="modes[m.id]">
          <option :value="undefined">Not included</option>
          <option value="">Not included</option>
          <option value="automatic">Empty input automatically</option>
          <option value="suggested">Suggested</option>
        </select></label
      >
      <button type="button" :disabled="busy" @click="saveDefaults">
        Save defaults
      </button>
    </section>
    <section class="dashboard-panel dashboard-inset journal-section">
      <header class="journal-toolbar">
        <h2>Reminder rules</h2>
        <button type="button" @click="newRule">New rule</button>
      </header>
      <article v-for="r in rules" :key="r.id" class="journal-row">
        <div>
          <strong>{{ r.label }}</strong>
          <p>
            {{ r.trigger.replaceAll("_", " ") }} ·
            {{ r.enabled ? "Enabled" : "Disabled" }}
          </p>
        </div>
        <button
          type="button"
          @click="
            ruleDraft = {
              ...r,
              weekdays: [...r.weekdays],
              metricIds: [...r.metricIds],
            }
          "
        >
          Edit
        </button>
      </article>
      <form v-if="ruleDraft" class="journal-section" @submit.prevent="saveRule">
        <label
          >Label<input
            v-model="ruleDraft.label"
            required
            maxlength="100" /></label
        ><label
          >Optional prompt<textarea
            v-model="ruleDraft.prompt"
            maxlength="1000"
            rows="3"
          ></textarea>
        </label>
        <label
          >Trigger<select v-model="ruleDraft.trigger">
            <option value="daily">Every day</option>
            <option value="weekly">Weekly</option>
            <option value="workout">New completed workout</option>
            <option value="nutrition_complete">Nutrition day completed</option>
          </select></label
        >
        <p v-if="ruleDraft.timezone !== timezone()" class="muted">
          Existing reminder time zone: {{ ruleDraft.timezone }}
        </p>
        <label
          v-if="ruleDraft.trigger === 'daily' || ruleDraft.trigger === 'weekly'"
          >Local time<TimePicker
            v-model="ruleDraft.localTime"
            label="Local time"
            required
        /></label>
        <div v-if="ruleDraft.trigger === 'weekly'" class="journal-toolbar">
          <label
            v-for="(day, i) in [
              'Mon',
              'Tue',
              'Wed',
              'Thu',
              'Fri',
              'Sat',
              'Sun',
            ]"
            :key="day"
            class="journal-check"
            ><input
              v-model="ruleDraft.weekdays"
              type="checkbox"
              :value="i + 1"
            />{{ day }}</label
          >
        </div>
        <h3>Optional metric inputs</h3>
        <label v-for="m in active" :key="m.id" class="journal-check"
          ><input
            v-model="ruleDraft.metricIds"
            type="checkbox"
            :value="m.id"
          />{{ m.name }}</label
        >
        <label class="journal-check"
          ><input v-model="ruleDraft.enabled" type="checkbox" /> Enabled</label
        >
        <div class="journal-toolbar">
          <button type="submit" :disabled="busy">Save rule</button
          ><button type="button" @click="ruleDraft = undefined">Cancel</button>
        </div>
      </form>
    </section>
  </div>
</template>
