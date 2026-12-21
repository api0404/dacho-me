<script setup lang="ts">
import { onMounted, onUnmounted, ref, computed } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";

type Status = {
  state: string;
  connected: boolean;
  running: boolean;
  lastSuccess?: string;
  lastError?: string | null;
  nextRun?: string | null;
  records: number;
  profiles: number;
  sessions: number;
  discovery: {
    total: number;
    completed: number;
    lastCompletedAt: string | null;
  };
};
const base = "/training/sports";
const status = ref<Status>(),
  busy = ref(false),
  error = ref(""),
  notice = ref("");
const email = ref(""),
  code = ref(""),
  codeSent = ref(false),
  token = ref("");
const managing = ref(false),
  advanced = ref(false);
const needsAuth = computed(() =>
  ["auth_required", "account_mismatch"].includes(status.value?.state ?? ""),
);
const discovering = computed(
  () =>
    !!status.value?.connected &&
    status.value.discovery.completed < status.value.discovery.total,
);
const progress = computed(() => status.value?.discovery);
let timer: ReturnType<typeof setInterval> | undefined,
  loading = false;
let active = true;
function changed() {
  window.dispatchEvent(
    new CustomEvent("dacho:data-changed", {
      detail: { path: "/api/training/sports" },
    }),
  );
}
async function loadStatus() {
  if (loading) return;
  loading = true;
  try {
    const next = (
      await apiJson<{ skiline: Status }>(base + "/providers", {
        cache: "no-store",
      })
    ).skiline;
    const old = status.value;
    if (!active) return;
    status.value = next;
    if (
      old &&
      (old.records !== next.records ||
        old.profiles !== next.profiles ||
        old.sessions !== next.sessions ||
        old.lastSuccess !== next.lastSuccess)
    )
      changed();
  } finally {
    loading = false;
  }
}
async function act(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await action();
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : "Could not complete the action.";
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  void act(loadStatus);
  timer = setInterval(() => {
    if (!busy.value) void loadStatus().catch(() => undefined);
  }, 5000);
});
onUnmounted(() => {
  active = false;
  clearInterval(timer);
});
async function sendCode() {
  await act(async () => {
    await apiJson(base + "/skiline/request-code", {
      method: "POST",
      body: JSON.stringify({ email: email.value }),
    });
    codeSent.value = true;
    notice.value = "Check your email.";
  });
}
async function verify() {
  await act(async () => {
    const value = code.value;
    code.value = "";
    await apiJson(base + "/skiline/verify-code", {
      method: "POST",
      body: JSON.stringify({ email: email.value, code: value }),
    });
    codeSent.value = false;
    email.value = "";
    managing.value = false;
    await loadStatus();
  });
}
async function connectToken() {
  await act(async () => {
    const value = token.value;
    token.value = "";
    await apiJson(base + "/skiline/connection", {
      method: "PUT",
      body: JSON.stringify({ token: value }),
    });
    managing.value = false;
    await loadStatus();
  });
}
async function sync() {
  await act(async () => {
    status.value = await apiJson<Status>(base + "/skiline/sync", {
      method: "POST",
      body: "{}",
    });
    notice.value = "History refresh queued.";
  });
}
async function disconnect() {
  if (!confirm("Disconnect Skiline? Imported records remain.")) return;
  await act(async () => {
    await apiJson(base + "/skiline/connection", { method: "DELETE" });
    await loadStatus();
  });
}
</script>
<template>
  <div class="dashboard-stack">
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="act(loadStatus)">
        Refresh
      </button></InlineNotice
    >
    <p v-if="notice && !managing" role="status">{{ notice }}</p>
    <LoadingSkeleton v-if="!status && !error" label="Checking Skiline…" />
    <section v-else class="dashboard-panel dashboard-inset">
      <SectionHeading title="Connection" />
      <ConnectionStatus
        :label="
          status?.running
            ? 'Synchronizing'
            : needsAuth
              ? 'Reconnect required'
              : discovering
                ? 'Discovering history'
                : (status?.state.replaceAll('_', ' ') ?? 'Status unavailable')
        "
        :failed="needsAuth"
      />
      <p class="muted">
        Skiline imports your registered ski-pass activity directly, without
        continuous GPS tracking. Disconnecting preserves imported records.
      </p>
      <div class="page-toolbar-controls">
        <button
          type="button"
          :disabled="busy || status?.running"
          @click="managing = true"
        >
          {{ status?.connected ? "Reconnect" : "Connect Skiline" }}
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
    <section v-if="status" class="dashboard-panel dashboard-inset">
      <SectionHeading title="Ski history">
        <button
          v-if="status.connected && !needsAuth"
          type="button"
          :disabled="busy || status.running || discovering"
          @click="sync"
        >
          Refresh history
        </button>
      </SectionHeading>
      <dl class="dashboard-stat-grid">
        <div class="dashboard-stat">
          <dt>Ski sessions</dt>
          <dd>{{ status.sessions }}</dd>
        </div>
        <div class="dashboard-stat">
          <dt>Source records</dt>
          <dd>{{ status.records }}</dd>
        </div>
        <div class="dashboard-stat">
          <dt>Profiles</dt>
          <dd>{{ status.profiles }}</dd>
        </div>
      </dl>
      <template v-if="status.connected && progress">
        <p v-if="needsAuth" class="muted">
          Reconnect to continue synchronization.
        </p>
        <template v-else-if="discovering">
          <p>
            Discovering all seasons · {{ progress.completed }} /
            {{ progress.total }}
          </p>
          <progress
            :value="progress.completed"
            :max="progress.total"
            aria-label="Season discovery progress"
          />
          <p class="muted">
            History is imported in the background. You can close this page.
          </p>
          <p v-if="status.lastError" class="muted">
            A provider request could not finish. Synchronization will resume
            automatically.
          </p>
        </template>
        <template v-else>
          <p class="muted">
            All seasons checked. The current season is refreshed automatically.
          </p>
          <p v-if="progress.lastCompletedAt" class="muted">
            History checked ·
            {{ new Date(progress.lastCompletedAt).toLocaleString() }}
          </p>
        </template>
        <p v-if="status.lastSuccess" class="muted">
          Last successful sync ·
          {{ new Date(status.lastSuccess).toLocaleString() }}
        </p>
      </template>
      <a href="/training#all-sessions">View activity history</a>
    </section>
    <AppSheet
      :open="managing"
      title="Connect Skiline"
      close-text="Close"
      @close="
        managing = false;
        code = '';
        token = '';
      "
    >
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <p v-if="notice" role="status">{{ notice }}</p>
      <form class="activity-editor" @submit.prevent="sendCode">
        <label
          >Email<input
            v-model="email"
            type="email"
            required
            autocomplete="email"
        /></label>
        <button class="dashboard-primary" :disabled="busy">
          {{ codeSent ? "Send another code" : "Send email code" }}
        </button>
      </form>
      <form v-if="codeSent" class="activity-editor" @submit.prevent="verify">
        <label
          >Five-digit code<input
            v-model="code"
            inputmode="numeric"
            pattern="[0-9]{5}"
            maxlength="5"
            autocomplete="one-time-code"
            required
        /></label>
        <button class="dashboard-primary" :disabled="busy">Connect</button>
      </form>
      <button type="button" @click="advanced = !advanced">
        Advanced connection options
      </button>
      <form
        v-if="advanced"
        class="activity-editor"
        @submit.prevent="connectToken"
      >
        <label
          >Existing MySkiline token<input
            v-model="token"
            type="password"
            maxlength="16384"
            autocomplete="off"
            required
        /></label>
        <button :disabled="busy">Connect token</button>
      </form>
    </AppSheet>
  </div>
</template>
<style src="../physical-activity/activity-editor.css"></style>
<style scoped>
progress {
  width: 100%;
}
</style>
