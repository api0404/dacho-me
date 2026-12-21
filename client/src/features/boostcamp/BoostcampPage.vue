<script setup lang="ts">
import SectionHeading from "../../shared/SectionHeading.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import type { BoostcampStatus, ReviewItem } from "./status";
import "./overview.css";

const status = ref<BoostcampStatus>();
const message = ref("");
const statusUnavailable = ref(false);
const starting = ref(false);
let refresh: ReturnType<typeof setInterval> | undefined;
let reading = false;
let statusGeneration = 0;

const connected = computed(() => status.value?.boostcampConnected);
const syncing = computed(() => starting.value || status.value?.running);
const health = computed(() => {
  if (statusUnavailable.value)
    return { text: "Status unavailable", tone: "warning" };
  if (!connected.value) return { text: "Setup needed", tone: "neutral" };
  if (syncing.value) return { text: "Syncing", tone: "neutral" };
  if (status.value?.error) return { text: "Sync failed", tone: "warning" };
  if (status.value?.result?.attention)
    return { text: "Needs review", tone: "warning" };
  if (!status.value?.lastSuccess)
    return { text: "Awaiting first sync", tone: "neutral" };
  if (
    status.value.nextRun &&
    Date.now() - Date.parse(status.value.nextRun) > 120_000
  )
    return { text: "Sync overdue", tone: "warning" };
  return { text: "Healthy", tone: "good" };
});
const history = computed(() => status.value?.syncHistory || []);
const results = {
  success: "Success",
  review: "Needs review",
  failed: "Failed",
};
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const calendar = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const dateAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const time = (value: string) => clock.format(new Date(value));
const date = (value: string) => calendar.format(new Date(value));
const timestamp = (value: string) => dateAndTime.format(new Date(value));
const reviewReasons: Record<string, string> = {
  exercise_identity_conflict:
    "The exercise could not be matched to its existing training records.",
  exercise_mapping_conflict:
    "The exercise matches more than one training label.",
  exercise_unmapped: "The exercise has no matching training label.",
  future_completion_time:
    "Boostcamp reported a workout that ends in the future.",
  invalid_completion_time: "Boostcamp supplied an invalid workout date.",
  no_confirmed_set_measurement:
    "Boostcamp supplied no confirmed measurement for this set.",
  retained_without_match:
    "The existing training record has no matching completed Boostcamp set.",
  separate_side_set:
    "The left or right entry could not be paired into one set.",
  set_identity_unresolved:
    "The set could not be matched safely to an existing training record.",
  workout_identity_collision:
    "Boostcamp supplied the same ID or program slot for multiple workouts.",
  workout_identity_conflict:
    "The workout matches conflicting training records.",
  workout_missing_stable_identity:
    "The workout has no stable ID or program slot.",
};
const reviewLabel = (item: ReviewItem) =>
  [
    item.date && Number.isFinite(Date.parse(item.date)) ? date(item.date) : "",
    item.workout,
    item.exercise,
    item.number == null
      ? ""
      : `${item.code === "retained_without_match" ? "Saved set" : "Boostcamp set"} ${item.number}`,
  ]
    .filter(Boolean)
    .join(" · ");

async function readStatus() {
  if (reading || starting.value) return;
  reading = true;
  const generation = statusGeneration;
  try {
    const next = await apiJson<BoostcampStatus>("/boostcamp/status");
    if (generation === statusGeneration) {
      status.value = next;
      statusUnavailable.value = false;
    }
  } catch {
    if (generation === statusGeneration) statusUnavailable.value = true;
  } finally {
    reading = false;
  }
}
async function syncNow() {
  message.value = "";
  starting.value = true;
  statusGeneration++;
  try {
    status.value = await apiJson<BoostcampStatus>("/boostcamp/sync", {
      method: "POST",
    });
    statusUnavailable.value = false;
  } catch (error) {
    message.value =
      error instanceof Error ? error.message : "Could not start sync.";
  } finally {
    starting.value = false;
  }
}

onMounted(() => {
  void readStatus();
  refresh = setInterval(() => {
    if (!document.hidden) void readStatus();
  }, 5000);
});
onUnmounted(() => {
  clearInterval(refresh);
});
</script>

<template>
  <div class="boostcamp-overview dashboard-stack">
    <section v-if="status" aria-labelledby="sync-heading">
      <SectionHeading heading-id="sync-heading" title="Sync status">
        <span class="sync-health" :data-tone="health.tone" role="status">{{
          health.text
        }}</span>
      </SectionHeading>
      <p v-if="!connected">
        <template v-if="!status.boostcampConnected"
          ><a href="/more?settings=boostcamp">Connect Boostcamp</a> to fetch
          workouts.</template
        >
      </p>
      <template v-else>
        <dl class="sync-timing">
          <div class="dashboard-stat">
            <dt>Last successful sync</dt>
            <dd>
              <time v-if="status.lastSuccess" :datetime="status.lastSuccess">
                <strong>{{ time(status.lastSuccess) }}</strong><span>{{
                  date(status.lastSuccess)
                }}</span> </time
              ><strong v-else>—</strong>
            </dd>
          </div>
          <div class="dashboard-stat">
            <dt>Next scheduled sync</dt>
            <dd>
              <time v-if="status.nextRun" :datetime="status.nextRun">
                <strong>{{ time(status.nextRun) }}</strong><span>{{
                  date(status.nextRun)
                }}</span> </time
              ><strong v-else>—</strong>
            </dd>
            <dd>Every {{ status.intervalMinutes }} minutes</dd>
          </div>
        </dl>
        <p v-if="status.result" class="sync-counts">
          <span>{{ status.result.create }} added</span>
          <span>{{ status.result.update }} updated</span>
          <span>{{ status.result.unchanged }} unchanged</span>
        </p>
        <p v-if="status.result?.programSync" class="sync-panel-note">
          <template v-if="status.result.programSync.state === 'imported'"
            >Program: {{ status.result.programSync.title }} ·
            {{ status.result.programSync.version }} ·
            {{
              status.result.programSync.changed ? "Updated" : "Unchanged"
            }}</template
          >
          <template v-else
            >Program not updated ·
            {{
              status.result.programSync.reason?.replaceAll("_", " ")
            }}</template
          >
        </p>
        <details v-if="status.result?.programAudit" class="dashboard-panel">
          <summary>Program sync · API discovery</summary>
          <p class="sync-panel-note">
            Checked {{ timestamp(status.result.programAudit.checkedAt) }}.
            Read-only discovery; the existing plan is unchanged.
          </p>
          <details
            v-for="source in status.result.programAudit.sources"
            :key="source.source"
            class="history-review"
          >
            <summary>
              {{ source.source.replaceAll("_", " ") }} ·
              {{ source.status.replaceAll("_", " ") }}
            </summary>
            <ul v-if="source.fields.length" class="sync-list">
              <li v-for="field in source.fields" :key="field.path">
                <strong class="boostcamp-audit-field">{{ field.path }}</strong>
                <span
                  >{{ field.types.join(" / ")
                  }}<template v-if="field.counts?.length">
                    · count {{ field.counts.join(", ") }}</template
                  ><template v-if="field.states?.length">
                    · {{ field.states.join(", ") }}</template
                  ></span
                >
              </li>
            </ul>
          </details>
        </details>
        <InlineNotice v-if="status.error">{{ status.error }}</InlineNotice>
        <details v-else-if="status.result?.attention" class="dashboard-panel">
          <summary>
            Review sync issues<span v-if="status.result.reviewCount">
              ({{ status.result.reviewCount }})</span
            >
          </summary>
          <ul v-if="status.result.review?.length" class="sync-list">
            <li v-for="(item, index) in status.result.review" :key="index">
              <strong v-if="reviewLabel(item)">{{ reviewLabel(item) }}</strong>
              <span>{{
                reviewReasons[item.code] ?? "Compare this item in Boostcamp."
              }}</span>
            </li>
          </ul>
          <p
            v-if="
              (status.result.reviewCount ?? 0) >
              (status.result.review?.length ?? 0)
            "
            class="sync-panel-note"
          >
            Showing the first {{ status.result.review?.length }} issues.
          </p>
          <p v-if="!status.result.review?.length" class="sync-panel-note">
            This run has no saved details. Use Sync now to check again.
          </p>
        </details>
        <InlineNotice v-if="message">{{ message }}</InlineNotice>
        <div class="actions">
          <button
            class="sync-now dashboard-primary"
            type="button"
            :disabled="syncing"
            @click="syncNow"
          >
            {{ syncing ? "Syncing…" : "Sync now" }}
          </button>
          <a class="module-link" href="/more?settings=boostcamp#training-sync"
            >Sync settings</a
          >
        </div>
      </template>
    </section>
    <InlineNotice v-else-if="statusUnavailable"
      >Could not load sync status. Retrying…</InlineNotice
    >
    <LoadingSkeleton v-else layout="cards" label="Loading sync status…" />

    <div v-if="status" class="boostcamp-activity">
      <details
        class="dashboard-panel sync-history"
        aria-labelledby="history-heading"
      >
        <summary id="history-heading">
          Sync history <span class="muted">({{ history.length }} runs)</span>
        </summary>
        <ul v-if="history.length" class="sync-list">
          <li
            v-for="(run, index) in history"
            :key="run.finishedAt + index"
            class="sync-history-entry"
          >
            <span
              ><time :datetime="run.finishedAt">{{
                timestamp(run.finishedAt)
              }}</time
              ><template v-if="run.trigger">
                ·
                {{
                  run.trigger === "manual" ? "Manual" : "Scheduled"
                }}</template
              ></span
            >
            <span class="history-outcome" :data-outcome="run.outcome">{{
              results[run.outcome]
            }}</span>
            <details v-if="run.review?.length" class="history-review">
              <summary>
                Review details<span v-if="run.reviewCount">
                  ({{ run.reviewCount }})</span
                >
              </summary>
              <ul class="sync-list">
                <li
                  v-for="(item, detailIndex) in run.review"
                  :key="detailIndex"
                >
                  <strong v-if="reviewLabel(item)">{{
                    reviewLabel(item)
                  }}</strong>
                  <span>{{
                    reviewReasons[item.code] ??
                    "Compare this item in Boostcamp."
                  }}</span>
                </li>
              </ul>
            </details>
          </li>
        </ul>
        <p v-else class="sync-panel-note">
          Run history will appear after the next sync.
        </p>
      </details>
    </div>
  </div>
</template>
