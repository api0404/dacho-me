<script setup lang="ts">
import RowMenu from "../../shared/RowMenu.vue";
import DatePicker from "../../shared/DatePicker.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import TimePicker from "../../shared/TimePicker.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import PageToolbar from "../../shared/PageToolbar.vue";
import { appUser } from "../../shared/mobile/access";
import { confirmBooking, pendingBooking } from "../../shared/pendingBooking";
import DecimalField from "../../shared/DecimalField.vue";
import { mobile } from "../../shared/mobile/runtime";
import { toast } from "../../shared/mobile/toast";
import SectionHeading from "../../shared/SectionHeading.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { usePageRefresh } from "../../shared/pageRefresh";
import { computed, nextTick, onMounted, onActivated, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { navigate } from "../../shared/navigation";
import { useLocationUrl } from "../../shared/useLocationUrl";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import { formatDay, today } from "../nutrition/types";
import FitnessMedia from "../fitness-media/FitnessMedia.vue";
import BodyMeasurements from "./BodyMeasurements.vue";
import WidgetHeaderAction from "../home/WidgetHeaderAction.vue";
import { weightOverview } from "../home/model";
import WeightChart from "./WeightChart.vue";
import WeightSummary from "./WeightSummary.vue";
import { weightSummary } from "./summary";
import {
  byDate,
  dailyValues,
  dayNumber,
  fitWeightTrend,
  kgText,
  projectTarget,
  projectWeight,
  projectionHorizons,
  ranges,
  rollingTrend,
  startOfRange,
  timeLabel,
  DAY_MS,
  weightGoalLabel,
  weightGoalBoundary,
  type Measurement,
  type ProjectionHorizon,
  type Range,
  type WeightSettings,
} from "./model";
import "./weight.css";

const props = defineProps<{ settingsOnly?: boolean }>();
const { url, follow } = useLocationUrl();
const view = computed(() => {
  if (props.settingsOnly) return "settings";
  const hash = url.value.hash.slice(1);
  const requested =
    hash === "weight" ||
    hash === "body" ||
    hash === "photos" ||
    hash === "settings"
      ? hash
      : url.value.searchParams.get("view");
  return requested === "body" ||
    requested === "photos" ||
    requested === "settings"
    ? requested
    : "weight";
});
const showBody = computed(() => view.value === "body");
const showSettings = computed(() => view.value === "settings");
const settings = ref<WeightSettings>();
const measurements = ref<Measurement[]>([]);
const currentDay = ref(today());
const range = useViewPreference<Range>("weight:chart-range", "30D", ranges);
const horizon = useViewPreference<ProjectionHorizon | 0>(
  "weight:projection",
  0,
  [0, ...projectionHorizons],
);
const kg = ref<number | null>(null);
const day = ref(currentDay.value);
const time = ref("");
// Time and note are optional details of a new measurement.
const details = ref(false);
const note = ref("");
const editing = ref<Measurement>();
const busy = ref(false);
const loading = ref(true);
const measurementsLoaded = ref(false);
const error = ref("");
const feedback = ref("");
let requestId = 0;
let booking: { key: string; id: string; storageKey?: string } | undefined;

const configured = computed(() => !!settings.value);
const ordered = computed(() =>
  byDate(measurements.value.filter((entry) => entry.day <= currentDay.value)),
);
const days = computed(() => dailyValues(ordered.value));
const now = computed(() => dayNumber(currentDay.value));
const latest = computed(() => ordered.value.at(-1));
const start = computed(() =>
  startOfRange(range.value, currentDay.value, ordered.value[0]?.day),
);
const shown = computed(() =>
  ordered.value.filter((entry) => dayNumber(entry.day) >= start.value),
);
const trend = computed(() =>
  rollingTrend(days.value).filter((point) => point.x >= start.value),
);
const fittedTrend = computed(() => fitWeightTrend(days.value, now.value));
const projection = computed(() =>
  horizon.value && fittedTrend.value
    ? projectWeight(fittedTrend.value, now.value, horizon.value)
    : null,
);
const goalDate = computed(() =>
  fittedTrend.value && settings.value?.target != null
    ? projectTarget(
        fittedTrend.value,
        now.value,
        weightGoalBoundary(
          fittedTrend.value.weightAt(now.value),
          settings.value.target,
          settings.value.activeGoal?.targetMax,
        ),
      )
    : null,
);
const forecastDate = (value: number) =>
  formatDay(new Date(Math.floor(value) * DAY_MS).toISOString().slice(0, 10));
/** The same numbers, fallbacks and rounding as the Weight card on Home. */
const overview = computed(() =>
  weightOverview(measurements.value, currentDay.value, settings.value?.target),
);
const facts = computed(() =>
  weightSummary(
    overview.value,
    currentDay.value,
    currentDay.value,
    settings.value,
  ),
);
const goalHeadline = computed(() => {
  if (facts.value.gap === 0) return "Goal reached";
  return facts.value.goal || `Goal ${kgText(settings.value!.target!)} kg`;
});
const goalForecast = computed(() => {
  if (facts.value.gap === 0 || !measurementsLoaded.value) return "";
  if (typeof goalDate.value === "number")
    return `At this rate on ${forecastDate(goalDate.value)}`;
  if (goalDate.value === "away")
    return "The recent trend is moving away from your goal.";
  if (goalDate.value === "beyond")
    return "At this rate, your goal is more than a year away.";
  return "Not enough recent measurements for a reliable estimate.";
});
const goalContext = computed(() => {
  const goal = settings.value?.activeGoal;
  if (!goal) return "";
  return [
    "due " + formatDay(goal.deadline),
    goal.targetMax != null &&
      `${kgText(goal.target)}–${kgText(goal.targetMax)} kg`,
    weightGoalLabel(settings.value?.direction ?? goal.direction),
    goal.achievedAt && "Achieved",
  ]
    .filter(Boolean)
    .join(" · ");
});
const reversed = computed(() => [...ordered.value].reverse());
// Phones scroll the page itself, so the list grows in steps.
const listLimit = ref(10);
const listed = computed(() =>
  mobile.value ? reversed.value.slice(0, listLimit.value) : reversed.value,
);
const sourceNames: Record<string, string> = {
  Manuell: "Manual",
  "Smart-Waage": "Smart scale",
  ChatGPT: "ChatGPT",
  Import: "Import",
};
const failure = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Could not update Weight.";

async function load(quiet = false, refreshSettings = false) {
  const request = ++requestId,
    freshnessVersion = refresh.freshness.capture();
  if (!quiet) {
    loading.value = true;
    error.value = "";
  }
  if (day.value === currentDay.value && !kg.value) day.value = today();
  currentDay.value = today();
  try {
    if (!settings.value || refreshSettings) {
      const config = await apiJson<WeightSettings>("/weight/settings");
      if (request !== requestId) return;
      settings.value = config;
    }
    if (!configured.value) return;
    const result = await apiJson<{ measurements: Measurement[] }>(
      "/weight/measurements",
    );
    if (request !== requestId) return;
    measurements.value = result.measurements;
    measurementsLoaded.value = true;
    refresh.freshness.markFresh(freshnessVersion);
    error.value = "";
  } catch (cause) {
    if (request === requestId) error.value = failure(cause);
  } finally {
    if (request === requestId) loading.value = false;
  }
}

async function add() {
  if (busy.value || kg.value === null || !configured.value) return;
  const values = {
    kg: kg.value,
    day: day.value,
    time: details.value ? time.value : "",
    ...(details.value && note.value.trim() && { notes: note.value.trim() }),
  };
  const key = JSON.stringify(values);
  busy.value = true;
  if (booking?.key !== key)
    booking = {
      key,
      ...(await pendingBooking("weight", values, appUser.value?.id)),
    };
  feedback.value = "";
  error.value = "";
  try {
    ++requestId;
    loading.value = false;
    const created = await apiJson<Measurement>("/weight/measurements", {
      method: "POST",
      body: JSON.stringify({ ...values, booking: booking.id }),
    });
    if (!created?.id || !Number.isFinite(created.kg))
      throw new Error(
        "The save could not be confirmed. Refresh before retrying.",
      );
    measurements.value = [
      ...measurements.value.filter((entry) => entry.id !== created.id),
      created,
    ];
    await confirmBooking(booking!);
    booking = undefined;
    if (kg.value === values.kg && time.value === values.time) {
      kg.value = null;
      time.value = "";
      note.value = "";
    }
    feedback.value = "Measurement saved.";
  } catch (cause) {
    error.value = failure(cause);
  } finally {
    busy.value = false;
  }
}

async function edit() {
  if (!editing.value || busy.value) return;
  const entry = { ...editing.value };
  busy.value = true;
  error.value = "";
  feedback.value = "";
  try {
    ++requestId;
    loading.value = false;
    const saved = await apiJson<Measurement>(
      "/weight/measurements/" + entry.id,
      { method: "PATCH", body: JSON.stringify(entry) },
    );
    measurements.value = measurements.value.map((item) =>
      item.id === saved.id ? saved : item,
    );
    editing.value = undefined;
    feedback.value = "Measurement updated.";
  } catch (cause) {
    error.value = failure(cause);
  } finally {
    busy.value = false;
  }
}

async function remove(entry: Measurement) {
  if (
    busy.value ||
    !confirm(
      "Remove the " +
        kgText(entry.kg) +
        " kg measurement from " +
        formatDay(entry.day) +
        "?",
    )
  )
    return;
  busy.value = true;
  error.value = "";
  feedback.value = "";
  try {
    ++requestId;
    loading.value = false;
    await apiJson(
      "/weight/measurements/" +
        entry.id +
        "?revision=" +
        encodeURIComponent(entry.revision),
      { method: "DELETE" },
    );
    measurements.value = measurements.value.filter(
      (item) => item.id !== entry.id,
    );
    if (editing.value?.id === entry.id) editing.value = undefined;
    feedback.value = "Measurement removed.";
  } catch (cause) {
    error.value = failure(cause);
  } finally {
    busy.value = false;
  }
}

const isWeightView = () =>
  location.pathname.replace(/\/$/, "") === "/weight" && view.value === "weight";

async function syncRenphoOnPull() {
  const account = appUser.value?.id;
  const href = location.href;
  const stillOnWeight = () =>
    isWeightView() && location.href === href && appUser.value?.id === account;
  if (!account || !stillOnWeight()) return;
  try {
    const status = await apiJson<{
      connected: boolean;
      running: boolean;
      state: string;
    }>("/weight/renpho", { cache: "no-store" });
    if (!stillOnWeight() || !status.connected) return;
    if (status.running) {
      toast("RENPHO is already syncing.");
      return;
    }
    if (
      status.state === "auth_required" ||
      status.state === "account_mismatch"
    ) {
      toast("Reconnect RENPHO in Settings to sync.", "error");
      return;
    }
    await apiJson("/weight/renpho/sync", { method: "POST", body: "{}" });
    if (stillOnWeight()) toast("RENPHO sync queued.");
  } catch (cause) {
    if (stillOnWeight())
      toast(
        cause instanceof Error ? cause.message : "Could not queue RENPHO sync.",
        "error",
      );
  }
}

usePageRefresh(syncRenphoOnPull, isWeightView);

const refresh = useRecordRefresh({
  domains: ["weight"],
  isActive: isWeightView,
  canRefresh: () =>
    !busy.value && !loading.value && !editing.value && configured.value,
  load: () => load(true, true),
});
watch(feedback, (value) => {
  if (mobile.value && value) toast(value);
});
watch(view, (next) => {
  if (next === "weight") void load(false, true);
});
onMounted(() => {
  if (view.value === "weight") void load();
});

let handledQuickAction = "";
async function focusQuickAction() {
  if (url.value.searchParams.get("action") !== "log") {
    handledQuickAction = "";
    return;
  }
  if (
    loading.value ||
    view.value !== "weight" ||
    handledQuickAction === url.value.href
  )
    return;
  await nextTick();
  const field = document.querySelector<HTMLInputElement>(
    '.weight-add-form input[role="spinbutton"]',
  );
  if (
    !field ||
    location.pathname !== url.value.pathname ||
    url.value.searchParams.get("action") !== "log"
  )
    return;
  handledQuickAction = url.value.href;
  const clean = new URL(url.value.href);
  clean.searchParams.delete("action");
  navigate(clean.href, { replace: true, restore: true });
  requestAnimationFrame(() => {
    field.scrollIntoView({ block: "center" });
    field.focus({ preventScroll: true });
  });
}
watch([() => url.value.href, loading], focusQuickAction);
onActivated(() => {
  void focusQuickAction();
});
</script>

<template>
  <component
    :is="settingsOnly ? 'div' : 'main'"
    :class="{ 'settings-embedded': settingsOnly }"
    class="account-page dashboard-page weight-page page-grid site-frame"
  >
    <PageHeader
      v-if="!settingsOnly"
      :title="settingsOnly ? 'Body settings' : 'Body'"
    >
      <template #actions>
        <JsonExportButton v-if="showBody" key="body" scope="body" />
        <JsonExportButton
          v-else-if="view === 'weight' && configured"
          key="weight"
          scope="weight"
        />
        <a v-if="!settingsOnly" class="module-link" href="/goals"
          >Goals</a
        ></template
      >
    </PageHeader>
    <PageTabs v-if="!settingsOnly" class="weight-nav" label="Body">
      <a
        href="/weight#weight"
        :aria-current="view === 'weight' ? 'location' : undefined"
        @click="follow"
        >Weight</a
      >
      <a
        href="/weight#body"
        :aria-current="showBody ? 'location' : undefined"
        @click="follow"
        >Measurements</a
      >
      <a
        href="/weight#photos"
        :aria-current="view === 'photos' ? 'location' : undefined"
        @click="follow"
        >Photos</a
      >
    </PageTabs>
    <div v-if="showSettings" class="page-body dashboard-stack">
      <a href="/goals">Manage weight goals</a>
    </div>
    <BodyMeasurements v-else-if="showBody" />
    <FitnessMedia v-else-if="view === 'photos'" area="body" class="page-body" />
    <div v-else class="page-body">
      <PageToolbar v-if="configured" title="Weight"
        ><PeriodSelector
          v-model="range"
          label="Chart range"
          :options="
            ranges.map((value) => ({
              value,
              label: {
                '7D': 'Last 7 days',
                '30D': 'Last 30 days',
                '90D': 'Last 90 days',
                '1Y': 'Last year',
                All: 'All time',
              }[value],
            }))
          "
          toolbar
      /></PageToolbar>
      <InlineNotice v-if="feedback && !mobile" class="weight-feedback">{{
        feedback
      }}</InlineNotice>
      <InlineNotice v-if="error" class="weight-error" tone="error"
        >{{ error }}
        <button type="button" @click="load()">Refresh</button></InlineNotice
      >
      <LoadingSkeleton
        v-if="loading && (!settings || (configured && !measurementsLoaded))"
        layout="chart"
        label="Loading weight tracking…"
      />
      <section v-else-if="!settings">
        <InlineNotice>Weight tracking is unavailable.</InlineNotice>
      </section>

      <template v-else>
        <section
          class="dashboard-panel dashboard-inset weight-overview"
          aria-labelledby="weight-overview-heading"
        >
          <SectionHeading heading-id="weight-overview-heading" title="Overview"
            ><WidgetHeaderAction
              href="/weight?action=log#weight"
              icon="add"
              label="Log weight"
          /></SectionHeading>
          <p v-if="!latest && measurementsLoaded" class="weight-empty-info">
            No measurements recorded yet.
          </p>
          <div class="weight-overview-body">
            <WeightSummary
              v-if="latest"
              class="weight-current"
              :summary="facts"
              large
            >
              <p v-if="overview.average != null" class="widget-metric-label">
                Latest {{ kgText(latest.kg) }} kg ·
                <time :datetime="latest.stamp"
                  >{{ formatDay(latest.day)
                  }}<template v-if="latest.time">
                    · {{ latest.time }}</template
                  ></time
                >
              </p>
            </WeightSummary>
            <div class="weight-trend">
              <WeightChart
                v-if="shown.length"
                :measurements="shown"
                :trend="trend"
                :start="start"
                :end="now + 1"
                :target="settings.target"
                :projection="projection ?? undefined"
              />
              <p v-else-if="measurementsLoaded" class="weight-empty-info">
                {{
                  measurements.length
                    ? "No measurements in this range."
                    : "Your trend will appear after you log your first measurement."
                }}
              </p>
              <div v-if="shown.length" class="weight-projection">
                <label
                  ><span id="weight-projection-label">Projection</span>
                  <select
                    v-model="horizon"
                    aria-labelledby="weight-projection-label"
                  >
                    <option :value="0">Off</option>
                    <option
                      v-for="days in projectionHorizons"
                      :key="days"
                      :value="days"
                    >
                      {{ days }} days
                    </option>
                  </select>
                </label>
                <div
                  v-if="horizon && !projection"
                  class="weight-projection-note"
                  role="status"
                >
                  Not enough recent trend data for a projection.
                </div>
                <div
                  v-else-if="projection"
                  class="weight-projection-note"
                  role="status"
                >
                  <strong
                    >About
                    {{ kgText(Math.round(projection[1].kg * 10) / 10) }} kg on
                    {{ forecastDate(projection[1].x) }}</strong
                  >
                </div>
              </div>
            </div>
            <div class="weight-goal" role="status">
              <template v-if="settings.target != null">
                <strong>{{ goalHeadline }}</strong>
                <p v-if="goalForecast">{{ goalForecast }}</p>
              </template>
              <p v-else>No weight goal set.</p>
              <p v-if="settings.activeGoal" class="weight-goal-context">
                <a :href="'/goals?goal=' + settings.activeGoal.id">{{
                  settings.activeGoal.milestone || settings.activeGoal.name
                }}</a>
                · {{ goalContext }}
              </p>
              <a v-else class="weight-link" href="/goals">Manage goals</a>
            </div>
          </div>
        </section>

        <section
          class="dashboard-panel weight-log"
          aria-labelledby="weight-log-heading"
        >
          <div class="dashboard-heading">
            <h2 id="weight-log-heading">Log weight</h2>
            <button
              class="weight-link"
              type="button"
              :aria-expanded="details"
              aria-controls="weight-manual-time weight-manual-note"
              @click="details = !details"
            >
              {{ details ? "Remove details" : "Add time or note" }}
            </button>
          </div>
          <form
            class="weight-log-form weight-add-form"
            :class="{ 'with-time': details }"
            @submit.prevent="add"
          >
            <label
              >Weight (kg)<DecimalField
                v-model="kg"
                min="1"
                max="1000"
                step="any"
                placeholder="kg"
                required
            /></label>
            <label
              >Date<DatePicker v-model="day" :max="currentDay" required
            /></label>
            <label v-show="details" id="weight-manual-time"
              >{{ timeLabel(day, currentDay)
              }}<TimePicker v-model="time" :disabled="!details"
            /></label>
            <label v-show="details" id="weight-manual-note"
              >Note (optional)<input
                v-model="note"
                maxlength="1800"
                :disabled="!details"
                placeholder="After a long run"
            /></label>
            <button
              type="submit"
              class="weight-primary"
              :disabled="busy || loading"
            >
              {{ busy ? "Saving…" : "Add" }}
            </button>
          </form>
        </section>

        <section
          class="dashboard-panel weight-history"
          aria-labelledby="weight-history-heading"
        >
          <header class="dashboard-panel-header">
            <SectionHeading
              heading-id="weight-history-heading"
              title="Measurements"
              ><span v-if="reversed.length"
                >{{ reversed.length }} logged</span
              ></SectionHeading
            >
          </header>
          <p
            v-if="!reversed.length && measurementsLoaded"
            class="weight-empty-info"
          >
            Measurements you log will appear here.
          </p>
          <div
            v-else-if="reversed.length"
            class="weight-list-scroll"
            role="region"
            aria-label="Recorded measurements"
            tabindex="0"
          >
            <ul>
              <li v-for="entry in listed" :key="entry.id">
                <div class="weight-entry">
                  <div>
                    <strong>{{ kgText(entry.kg) }} kg</strong
                    ><small
                      ><time :datetime="entry.stamp"
                        >{{ formatDay(entry.day)
                        }}<template v-if="entry.time">
                          · {{ entry.time }}</template
                        ></time
                      ><template v-if="entry.source">
                        ·
                        {{
                          sourceNames[entry.source] ?? entry.source
                        }}</template
                      ></small
                    >
                    <p v-if="entry.notes" class="body-session-notes">
                      {{ entry.notes }}
                    </p>
                  </div>
                  <RowMenu
                    :label="
                      'Actions for ' +
                      kgText(entry.kg) +
                      ' kg on ' +
                      formatDay(entry.day)
                    "
                  >
                    <button
                      type="button"
                      :disabled="busy"
                      @click="editing = { ...entry }"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class="danger"
                      :disabled="busy"
                      @click="remove(entry)"
                    >
                      Remove
                    </button>
                  </RowMenu>
                </div>
                <form
                  v-if="editing?.id === entry.id"
                  class="weight-log-form with-time weight-edit"
                  @submit.prevent="edit"
                >
                  <label
                    >Weight (kg)<DecimalField
                      v-model="editing.kg"
                      min="1"
                      max="1000"
                      step="any"
                      required
                  /></label>
                  <label
                    >Date<DatePicker
                      v-model="editing.day"
                      :max="currentDay"
                      required
                  /></label>
                  <label
                    >Time (optional)<TimePicker v-model="editing.time"
                  /></label>
                  <label
                    >Note (optional)<input
                      v-model="editing.notes"
                      maxlength="1800"
                  /></label>
                  <div class="actions">
                    <button
                      type="submit"
                      class="weight-primary"
                      :disabled="busy"
                    >
                      Save</button
                    ><button type="button" @click="editing = undefined">
                      Cancel
                    </button>
                  </div>
                </form>
              </li>
            </ul>
            <button
              v-if="listed.length < reversed.length"
              type="button"
              class="weight-list-more"
              @click="listLimit += 20"
            >
              Show more
            </button>
          </div>
        </section>
      </template>
    </div>
  </component>
</template>
