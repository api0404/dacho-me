<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { publicOrigin } from "../../shared/hosts";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import ActivityKeyForm from "./ActivityKeyForm.vue";
import { sleepSignalLabels, type SleepOverview } from "./sleep";

const endpoint = publicOrigin + "/api/activity/sleep/signals";
const shortcuts = (["closed", "opened", "alarm"] as const).map((event) => ({
  name: "Sleep " + event,
  href: publicOrigin + "/api/activity-shortcuts/sleep/" + event,
}));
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
    error.value = errorMessage(cause, "Could not load sleep.");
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
      <a href="/training#sleep">View your sleep</a>
    </template>
    <details
      v-if="overview"
      class="sleep-group settings-disclosure"
      :open="!overview.lastSignal"
    >
      <summary>Set up your iPhone</summary>
      <ol class="sleep-steps">
        <li>
          Create your setup code and copy it.
          <ActivityKeyForm default-name="Sleep" :address="endpoint" />
        </li>
        <li>
          On your iPhone, add these three shortcuts. Paste the setup code when
          Shortcuts asks for it.
          <div class="actions">
            <a
              v-for="shortcut in shortcuts"
              :key="shortcut.name"
              :href="shortcut.href"
              >{{ shortcut.name }}</a
            >
          </div>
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
.sleep-steps .actions {
  margin-top: 6px;
}
</style>
