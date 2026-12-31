<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, ref } from "vue";
import { apiJson } from "../../shared/api";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import RowMenu from "../../shared/RowMenu.vue";
import TimePicker from "../../shared/TimePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import "../../shared/rule-list.css";
import {
  kinds,
  reminderTiming,
  scaleText,
  timezone,
  weekdayNames,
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
type Context = Kind | "standalone";
const contexts: Context[] = ["standalone", ...kinds];
const contextNames: Record<Context, string> = {
  standalone: "A free entry",
  calendar_day: "About a day",
  calendar_week: "About a week",
  nutrition_day: "About a day's food",
  workout: "About a workout",
};
const context = ref<Context>(),
  modes = ref<Record<string, string>>({});
const active = computed(() => props.metrics.filter((m) => !m.archived));
const metricName = (id: string) =>
  props.metrics.find((metric) => metric.id === id)?.name;
const namesOf = (ids: string[]) =>
  ids.map(metricName).filter(Boolean).join(", ");
function contextSummary(kind: Context) {
  const pick = (mode: string) =>
    namesOf(
      props.defaults
        .filter((item) => item.kind === kind && item.mode === mode)
        .map((item) => item.metricId),
    );
  const shown = pick("automatic"),
    offered = pick("suggested");
  return (
    [shown && "Asks for " + shown, offered && "Offers " + offered]
      .filter(Boolean)
      .join(" · ") || "Text only"
  );
}
type Sheet = InstanceType<typeof AppSheet>;
const ruleSheet = ref<Sheet>(),
  contextSheet = ref<Sheet>(),
  metricSheet = ref<Sheet>();
const scale = ref("5");
const busy = ref(false),
  error = ref("");
const pending = ref<{ signature: string; requestId: string }>();
function newMetric() {
  scale.value = "5";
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
function applyScale() {
  if (scale.value !== "custom" && metricDraft.value)
    Object.assign(metricDraft.value, {
      unit: "rating",
      minimum: 1,
      maximum: Number(scale.value),
      step: 1,
    });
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
    error.value = errorMessage(e, "Could not save settings.");
    return false;
  } finally {
    busy.value = false;
  }
}
async function saveMetric() {
  if (metricDraft.value && (await save("/journal/metrics", metricDraft.value)))
    metricSheet.value?.dismiss();
}
async function saveRule() {
  if (ruleDraft.value && (await save("/journal/rules", ruleDraft.value)))
    ruleSheet.value?.dismiss();
}
function editContext(kind: Context) {
  context.value = kind;
  modes.value = Object.fromEntries(
    props.defaults
      .filter((d) => d.kind === kind)
      .map((d) => [d.metricId, d.mode]),
  );
}
async function saveDefaults() {
  if (!context.value) return;
  const saved = await save(
    "/journal/defaults",
    {
      kind: context.value,
      items: Object.entries(modes.value)
        .filter(([, mode]) => mode === "automatic" || mode === "suggested")
        .map(([metricId, mode]) => ({ metricId, mode })),
    },
    "PUT",
  );
  if (saved) contextSheet.value?.dismiss();
}
</script>
<template>
  <div class="journal-section">
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <section class="dashboard-panel dashboard-inset journal-section">
      <header class="rule-heading">
        <h2>Reminders</h2>
        <button type="button" @click="newRule">Add reminder</button>
      </header>
      <p v-if="!rules.length" class="muted">
        A reminder asks you to reflect on Home and in Journal. You can always
        dismiss it.
      </p>
      <ul class="rule-list">
        <li v-for="r in rules" :key="r.id" :class="{ paused: !r.enabled }">
          <div>
            <p>
              <strong>{{ r.label }}</strong>
            </p>
            <small
              >{{ reminderTiming(r)
              }}<template v-if="namesOf(r.metricIds)">
                · asks for {{ namesOf(r.metricIds) }}</template
              >{{ r.enabled ? "" : " · Paused" }}</small
            >
          </div>
          <RowMenu :label="'Actions for ' + r.label">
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
            <button
              type="button"
              :disabled="busy"
              @click="save('/journal/rules', { ...r, enabled: !r.enabled })"
            >
              {{ r.enabled ? "Pause" : "Resume" }}
            </button>
          </RowMenu>
        </li>
      </ul>
    </section>
    <section class="dashboard-panel dashboard-inset journal-section">
      <h2>What each entry asks for</h2>
      <ul class="rule-list">
        <li v-for="kind in contexts" :key="kind">
          <div>
            <p>
              <strong>{{ contextNames[kind] }}</strong>
            </p>
            <small>{{ contextSummary(kind) }}</small>
          </div>
          <button
            type="button"
            :aria-label="'Change ' + contextNames[kind]"
            :disabled="!active.length"
            @click="editContext(kind)"
          >
            Change
          </button>
        </li>
      </ul>
    </section>
    <section class="dashboard-panel dashboard-inset journal-section">
      <header class="rule-heading">
        <h2>Ratings</h2>
        <button type="button" @click="newMetric">Add rating</button>
      </header>
      <ul class="rule-list">
        <li v-for="m in metrics" :key="m.id" :class="{ paused: m.archived }">
          <div>
            <p>
              <strong>{{ m.name }}</strong>
            </p>
            <small>{{ scaleText(m) }}{{ m.archived ? " · Hidden" : "" }}</small>
          </div>
          <RowMenu :label="'Actions for ' + m.name">
            <button type="button" @click="metricDraft = { ...m }">
              Rename
            </button>
            <button
              type="button"
              :disabled="busy"
              @click="save('/journal/metrics', { ...m, archived: !m.archived })"
            >
              {{ m.archived ? "Show again" : "Hide" }}
            </button>
          </RowMenu>
        </li>
      </ul>
      <small class="muted"
        >A rating keeps its scale so old entries stay comparable. For a
        different scale, add a new rating and hide the old one.</small
      >
    </section>

    <AppSheet
      ref="ruleSheet"
      :open="!!ruleDraft"
      :title="ruleDraft?.id ? 'Edit reminder' : 'New reminder'"
      close-text="Cancel"
      @close="ruleDraft = undefined"
    >
      <form v-if="ruleDraft" class="rule-form" @submit.prevent="saveRule">
        <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
        <label
          >Name<input
            v-model="ruleDraft.label"
            required
            maxlength="100"
            placeholder="Evening check-in"
        /></label>
        <label
          >When<select v-model="ruleDraft.trigger">
            <option value="daily">Every day</option>
            <option value="weekly">On some weekdays</option>
            <option value="workout">After a workout</option>
            <option value="nutrition_complete">
              After you complete a day's food
            </option>
          </select></label
        >
        <div v-if="ruleDraft.trigger === 'weekly'" class="rule-choices">
          <label v-for="(day, i) in weekdayNames" :key="day" class="check"
            ><input
              v-model="ruleDraft.weekdays"
              type="checkbox"
              :value="i + 1"
            />{{ day }}</label
          >
        </div>
        <label
          v-if="ruleDraft.trigger === 'daily' || ruleDraft.trigger === 'weekly'"
          >At<TimePicker
            v-model="ruleDraft.localTime"
            label="Reminder time"
            required
        /></label>
        <small v-if="ruleDraft.timezone !== timezone()" class="muted">
          This reminder uses the time zone {{ ruleDraft.timezone }}.
        </small>
        <label
          >Question (optional)<textarea
            v-model="ruleDraft.prompt"
            maxlength="1000"
            rows="2"
            placeholder="How was today?"
          ></textarea>
        </label>
        <template v-if="active.length">
          <span>Ask for</span>
          <div class="rule-choices">
            <label v-for="m in active" :key="m.id" class="check"
              ><input
                v-model="ruleDraft.metricIds"
                type="checkbox"
                :value="m.id"
              />{{ m.name }}</label
            >
          </div>
        </template>
        <button type="submit" class="dashboard-primary" :disabled="busy">
          Save reminder
        </button>
      </form>
    </AppSheet>
    <AppSheet
      ref="contextSheet"
      :open="!!context"
      :title="context ? contextNames[context] : 'Entry'"
      close-text="Cancel"
      @close="context = undefined"
    >
      <form class="rule-form" @submit.prevent="saveDefaults">
        <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
        <label v-for="m in active" :key="m.id"
          >{{ m.name
          }}<select
            :value="modes[m.id] ?? ''"
            @change="modes[m.id] = ($event.target as HTMLSelectElement).value"
          >
            <option value="">Leave out</option>
            <option value="automatic">Ask every time</option>
            <option value="suggested">Offer as a suggestion</option>
          </select></label
        >
        <button type="submit" class="dashboard-primary" :disabled="busy">
          Save
        </button>
      </form>
    </AppSheet>
    <AppSheet
      ref="metricSheet"
      :open="!!metricDraft"
      :title="metricDraft?.id ? 'Rename rating' : 'New rating'"
      close-text="Cancel"
      @close="metricDraft = undefined"
    >
      <form v-if="metricDraft" class="rule-form" @submit.prevent="saveMetric">
        <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
        <label
          >Name<input
            v-model="metricDraft.name"
            required
            maxlength="100"
            placeholder="Energy"
        /></label>
        <template v-if="!metricDraft.id">
          <label
            >What does it describe? (optional)<input
              v-model="metricDraft.meaning"
              maxlength="500"
          /></label>
          <label
            >Scale<select v-model="scale" @change="applyScale">
              <option value="5">1 to 5</option>
              <option value="10">1 to 10</option>
              <option value="custom">Something else</option>
            </select></label
          >
          <template v-if="scale === 'custom'">
            <div class="rule-pair">
              <label
                >From<input
                  v-model.number="metricDraft.minimum"
                  type="number"
                  step="any"
                  required
              /></label>
              <label
                >To<input
                  v-model.number="metricDraft.maximum"
                  type="number"
                  step="any"
                  required
              /></label>
            </div>
            <div class="rule-pair">
              <label
                >In steps of<input
                  v-model.number="metricDraft.step"
                  type="number"
                  step="any"
                  required
              /></label>
              <label>Unit<input v-model="metricDraft.unit" /></label>
            </div>
          </template>
          <div class="rule-pair">
            <label
              >{{ metricDraft.minimum }} means<input
                v-model="metricDraft.lowAnchor"
            /></label>
            <label
              >{{ metricDraft.maximum }} means<input
                v-model="metricDraft.highAnchor"
            /></label>
          </div>
        </template>
        <button type="submit" class="dashboard-primary" :disabled="busy">
          Save rating
        </button>
      </form>
    </AppSheet>
  </div>
</template>
