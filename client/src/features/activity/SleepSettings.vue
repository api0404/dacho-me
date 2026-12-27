<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { formatDate } from "../../shared/format";
import { publicOrigin } from "../../shared/hosts";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import ActivityKeyForm from "./ActivityKeyForm.vue";
import SleepNightForm from "./SleepNightForm.vue";
import {
  sleepQualities,
  sleepRange,
  sleepSignalLabels,
  type SleepOverview,
} from "./sleep";

const endpoint = publicOrigin + "/api/activity/sleep/signals";
const overview = ref<SleepOverview>(),
  busy = ref(false),
  error = ref("");
const lastSignal = computed(() => {
  const signal = overview.value?.lastSignal;
  return (
    signal &&
    sleepSignalLabels[signal.kind] +
      " · " +
      new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: overview.value?.timezone,
      }).format(new Date(signal.at))
  );
});
async function read() {
  busy.value = true;
  error.value = "";
  try {
    overview.value = await apiJson<SleepOverview>("/activity/sleep");
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not load sleep.";
  } finally {
    busy.value = false;
  }
}
onMounted(read);
</script>

<template>
  <section class="dashboard-panel dashboard-inset sleep-settings">
    <div class="dashboard-heading">
      <h2>Sleep</h2>
      <button type="button" :disabled="busy" @click="read">Refresh</button>
    </div>
    <p class="muted">
      Your iPhone notes when you last close and first open the apps you choose.
      Home asks you to confirm the times in the morning.
    </p>
    <LoadingSkeleton
      v-if="!overview && !error"
      layout="form"
      :count="2"
      label="Loading sleep…"
    />
    <template v-if="overview">
      <ConnectionStatus
        :label="lastSignal ? 'Receiving signals' : 'Setup needed'"
      />
      <p v-if="lastSignal" class="muted">Last signal: {{ lastSignal }}</p>
      <div v-if="overview.nights.length" class="sleep-group">
        <h3>Last 14 nights</h3>
        <details
          v-for="night in overview.nights"
          :key="night.day"
          class="settings-disclosure"
        >
          <summary>
            <span
              >{{ formatDate(night.day)
              }}<small>{{
                night.confirmed
                  ? "Confirmed" +
                    (night.confirmed.quality
                      ? " · " + sleepQualities[night.confirmed.quality - 1]
                      : "")
                  : "Not confirmed"
              }}</small></span
            >
            <span
              >{{ sleepRange(night.confirmed ?? night.estimate!)
              }}<small v-if="night.confirmed && night.estimate"
                >Phone: {{ sleepRange(night.estimate) }}</small
              ></span
            >
          </summary>
          <SleepNightForm :night="night" @saved="read" />
        </details>
      </div>
    </template>
    <details
      v-if="overview"
      class="sleep-group settings-disclosure"
      :open="!overview.lastSignal"
    >
      <summary>Set up your iPhone</summary>
      <ol class="sleep-steps">
        <li>
          Create a key and copy it.
          <ActivityKeyForm default-name="Sleep" />
        </li>
        <li>
          In Apple Shortcuts, create a shortcut named
          <strong>Sleep closed</strong> with one action,
          <strong>Get Contents of URL</strong>:
          <dl class="sleep-request">
            <dt>URL</dt>
            <dd>
              <code>{{ endpoint }}</code>
            </dd>
            <dt>Method</dt>
            <dd>POST</dd>
            <dt>Headers</dt>
            <dd><code>x-api-key</code> with your key</dd>
            <dt>Request Body</dt>
            <dd>
              JSON, with the text field <code>event</code> set to
              <code>closed</code>
            </dd>
          </dl>
        </li>
        <li>
          Duplicate it twice. Name the copies <strong>Sleep opened</strong> and
          <strong>Sleep alarm</strong>, and change <code>event</code> to
          <code>opened</code> and <code>alarm</code>.
        </li>
        <li>
          Under <strong>Automation</strong>, add these three. Choose
          <strong>Run Immediately</strong> for each and turn off
          <strong>Notify When Run</strong>.
          <ul>
            <li>
              <strong>App</strong>, <strong>Is Closed</strong>: runs Sleep
              closed. Choose every app you may use last at night.
            </li>
            <li>
              <strong>App</strong>, <strong>Is Opened</strong>: runs Sleep
              opened. Choose the same apps and those you open first in the
              morning.
            </li>
            <li>
              <strong>Alarm</strong>, <strong>Is Stopped</strong>: runs Sleep
              alarm for any alarm.
            </li>
          </ul>
        </li>
        <li>
          Open and close one of the apps, then refresh this page. The last
          signal appears above.
        </li>
      </ol>
    </details>
    <p v-if="overview" class="muted">
      Only signals between 18:00 and 14:00 are kept for the estimate. The app
      names are never sent.
    </p>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  </section>
</template>

<style scoped>
.sleep-group {
  margin-top: 12px;
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.sleep-group summary {
  cursor: pointer;
}
.sleep-group > summary {
  font-weight: 600;
}
.sleep-group details {
  border-bottom: 1px solid var(--line);
  padding-block: 8px;
}
.sleep-group details > summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 16px;
}
.sleep-group small {
  display: block;
  color: var(--muted);
}
.sleep-group details > summary > span:last-child {
  text-align: end;
}
.sleep-group details .sleep-form {
  margin-block: 12px 4px;
}
.sleep-steps {
  display: grid;
  gap: 12px;
  max-width: 70ch;
  padding-inline-start: 1.4em;
}
.sleep-steps ul {
  margin: 6px 0 0;
  padding-inline-start: 1.2em;
}
.sleep-steps code {
  overflow-wrap: anywhere;
}
.sleep-request {
  display: grid;
  grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
  gap: 4px 12px;
  margin: 6px 0 0;
}
.sleep-request dd {
  margin: 0;
}
</style>
