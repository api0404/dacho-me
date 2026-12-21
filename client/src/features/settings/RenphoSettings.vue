<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import ConnectionStatus from "./ConnectionStatus.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
type Status = {
  state: string;
  connected: boolean;
  running: boolean;
  lastSuccess?: string;
  lastError?: string;
  lastErrorMessage?: string;
  nextRun?: string;
  summary?: {
    weights: number;
    composition: number;
    duplicates: number;
    received?: number;
  };
};
const status = ref<Status>(),
  error = ref(""),
  busy = ref(false),
  notice = ref(""),
  managing = ref(false);
const email = ref(""),
  password = ref(""),
  confirmOwner = ref(false);
let timer: ReturnType<typeof setInterval> | undefined,
  active = true;
const base = "/weight/renpho";
async function load() {
  const next = await apiJson<Status>(base, { cache: "no-store" });
  if (!active) return;
  if (status.value && status.value.lastSuccess !== next.lastSuccess)
    window.dispatchEvent(
      new CustomEvent("dacho:data-changed", {
        detail: { path: "/api/weight/measurements" },
      }),
    );
  status.value = next;
}
async function act(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await action();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "RENPHO request failed.";
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  void act(load);
  timer = setInterval(() => {
    if (!busy.value) void load().catch(() => undefined);
  }, 5000);
});
onUnmounted(() => {
  active = false;
  clearInterval(timer);
  password.value = "";
});
async function connect() {
  await act(async () => {
    const body = JSON.stringify({
      email: email.value,
      password: password.value,
      confirmOwner: confirmOwner.value,
    });
    password.value = "";
    status.value = await apiJson<Status>(base + "/connection", {
      method: "PUT",
      body,
    });
    email.value = "";
    confirmOwner.value = false;
    managing.value = false;
    notice.value = "Connected. First import queued.";
  });
}
async function sync() {
  await act(async () => {
    status.value = await apiJson<Status>(base + "/sync", {
      method: "POST",
      body: "{}",
    });
    notice.value = "Synchronization queued.";
  });
}
async function disconnect() {
  if (!confirm("Disconnect RENPHO? Imported measurements remain.")) return;
  await act(async () => {
    status.value = await apiJson<Status>(base + "/connection", {
      method: "DELETE",
    });
  });
}
</script>
<template>
  <div class="dashboard-stack">
    <InlineNotice v-if="error && !managing" tone="error">{{
      error
    }}</InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
    <section class="dashboard-panel dashboard-inset">
      <SectionHeading title="RENPHO Health" />
      <ConnectionStatus
        :label="
          status?.running
            ? 'Synchronizing'
            : status?.lastError
              ? 'Sync failed'
              : (status?.state.replaceAll('_', ' ') ?? 'Checking…')
        "
        :failed="!!status?.lastError"
      />
      <p class="muted">
        Experimental, read-only cloud integration. Set up Wi-Fi and perform the
        first measurement in RENPHO Health. Only the authenticated account
        owner's measurements are imported.
      </p>
      <p class="muted">
        The unofficial API may stop working or invalidate the app session.
        Passwords are not retained; the encrypted provider session may require
        reconnection when it expires.
      </p>
      <div class="page-toolbar-controls">
        <button
          type="button"
          :disabled="busy || status?.running"
          @click="managing = true"
        >
          {{ status?.connected ? "Reconnect" : "Connect RENPHO" }}
        </button>
        <button
          v-if="status?.connected"
          type="button"
          :disabled="busy || status.running"
          @click="disconnect"
        >
          Disconnect
        </button>
      </div>
    </section>
    <section v-if="status?.connected" class="dashboard-panel dashboard-inset">
      <SectionHeading title="Measurement synchronization"
        ><button type="button" :disabled="busy || status.running" @click="sync">
          Sync now
        </button></SectionHeading
      >
      <p class="muted">
        Automatic checks every hour. Scale-derived body composition is an
        estimate, not manual anthropometry.
      </p>
      <p v-if="status.lastSuccess">
        Last successful sync ·
        {{ new Date(status.lastSuccess).toLocaleString() }}
      </p>
      <p v-if="status.lastError" role="status">
        {{
          status.lastErrorMessage ??
          "RENPHO could not complete the last sync. Try syncing again."
        }}
      </p>
      <p v-if="status.summary?.received === 0">
        {{
          status.lastError
            ? "Last successful sync: No measurements found."
            : "No measurements found in RENPHO Health."
        }}
      </p>
      <p v-else-if="status.summary">
        Last import: {{ status.summary.weights }} weight ·
        {{ status.summary.composition }} body sessions ·
        {{ status.summary.duplicates }} already imported
      </p>
      <a href="/weight">View weight history</a>
    </section>
    <AppSheet
      :open="managing"
      title="Connect RENPHO"
      @close="
        managing = false;
        password = '';
        confirmOwner = false;
      "
    >
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <form class="activity-editor" @submit.prevent="connect">
        <label
          >RENPHO email<input
            v-model="email"
            type="email"
            autocomplete="email"
            required
            maxlength="254"
        /></label>
        <label
          >RENPHO password<input
            v-model="password"
            type="password"
            autocomplete="current-password"
            required
            maxlength="256"
        /></label>
        <label
          ><input v-model="confirmOwner" type="checkbox" required /> Import only
          my own account-owner measurement profile.</label
        >
        <button class="dashboard-primary" :disabled="busy || !confirmOwner">
          Connect
        </button>
      </form>
    </AppSheet>
  </div>
</template>
<style src="../physical-activity/activity-editor.css"></style>
