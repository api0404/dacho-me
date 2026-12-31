<script setup lang="ts">
import { formatDateTime } from "../../shared/format";
import { errorMessage } from "../../shared/errorMessage";
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onUnmounted,
  ref,
} from "vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import { apiJson } from "../../shared/api";
import type { BoostcampStatus } from "./status";
defineProps<{ statusHref?: string }>();
const Diagnostics = defineAsyncComponent(() => import("./BoostcampPage.vue"));
const status = ref<BoostcampStatus>();
const intervalMinutes = ref(20),
  email = ref(""),
  password = ref("");
const managing = ref(false),
  diagnostics = ref(false),
  busy = ref(false);
const message = ref(""),
  error = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
const health = computed(() =>
  !status.value?.boostcampConnected
    ? "Disconnected"
    : status.value.error
      ? "Sync failed"
      : status.value.running
        ? "Syncing…"
        : "Connected",
);
function accept(next: BoostcampStatus) {
  const finished = status.value?.running && !next.running;
  status.value = next;
  intervalMinutes.value = next.intervalMinutes ?? 20;
  if (finished) {
    window.dispatchEvent(new Event("dacho:clear-records"));
    window.dispatchEvent(
      new CustomEvent("dacho:data-changed", {
        detail: { path: "/api/boostcamp/sync" },
      }),
    );
  }
  clearTimeout(timer);
  if (next.running && !disposed)
    timer = setTimeout(() => {
      void run(() => apiJson("/boostcamp/status"));
    }, 3000);
}
async function run(action: () => Promise<BoostcampStatus>, done = "") {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    const next = await action();
    if (!disposed) {
      accept(next);
      message.value = done;
    }
  } catch (cause) {
    error.value = errorMessage(cause, "Could not update Boostcamp.");
  } finally {
    busy.value = false;
  }
}
async function saveBoostcamp() {
  const body = JSON.stringify({ email: email.value, password: password.value });
  password.value = "";
  await run(
    () => apiJson("/boostcamp/connection", { method: "PUT", body }),
    "Boostcamp connected.",
  );
  if (status.value?.boostcampConnected && !error.value) managing.value = false;
}
function disconnect() {
  if (
    confirm(
      "Disconnect Boostcamp? Imported workouts will remain in your training history.",
    )
  )
    void run(
      () => apiJson("/boostcamp/connection", { method: "DELETE" }),
      "Boostcamp disconnected.",
    );
}
onMounted(() => {
  void run(() => apiJson("/boostcamp/status"));
});
onUnmounted(() => {
  disposed = true;
  clearTimeout(timer);
});
</script>
<template>
  <section id="boostcamp" class="dashboard-panel dashboard-inset">
    <h2>Boostcamp</h2>
    <LoadingSkeleton v-if="!status && !error" label="Loading connection…" />
    <template v-if="status"
      ><ConnectionStatus :label="health" :failed="!!status.error" />
      <p v-if="status.lastSuccess" class="muted">
        Last synced {{ formatDateTime(status.lastSuccess) }}
      </p>
      <p v-if="status.error" role="alert">{{ status.error }}</p>
      <div v-if="status.boostcampConnected" class="actions">
        <button
          type="button"
          :disabled="busy || status.running"
          @click="run(() => apiJson('/boostcamp/sync', { method: 'POST' }))"
        >
          {{ status.running ? "Syncing…" : "Sync now" }}</button><button
          type="button"
          :aria-expanded="managing"
          @click="managing = !managing"
        >
          Manage connection
        </button>
      </div>
      <form
        v-if="!status.boostcampConnected || managing"
        class="boostcamp-auth"
        @submit.prevent="saveBoostcamp"
      >
        <label
          >Boostcamp email<input
            v-model="email"
            type="email"
            maxlength="254"
            autocomplete="off"
            required /></label
        ><label
          >Boostcamp password<input
            v-model="password"
            type="password"
            maxlength="1024"
            autocomplete="off"
            required
        /></label>
        <div class="actions">
          <button :disabled="busy">
            {{
              status.boostcampConnected
                ? "Reconnect Boostcamp"
                : "Connect Boostcamp"
            }}</button><button
            v-if="status.boostcampConnected"
            type="button"
            :disabled="busy"
            @click="disconnect"
          >
            Disconnect Boostcamp
          </button>
        </div>
      </form>
      <form
        v-if="status.boostcampConnected"
        id="training-sync"
        @submit.prevent="
          run(
            () =>
              apiJson('/boostcamp/schedule', {
                method: 'PUT',
                body: JSON.stringify({ intervalMinutes }),
              }),
            'Sync interval saved.',
          )
        "
      >
        <label
          >Automatic sync interval (minutes)<input
            v-model.number="intervalMinutes"
            type="number"
            min="20"
            step="1"
            inputmode="numeric"
            required /></label
        ><button :disabled="busy">Save interval</button>
      </form>
    </template>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" role="alert">
      {{ error }}
      <button type="button" @click="run(() => apiJson('/boostcamp/status'))">
        Retry
      </button>
    </p>
    <details
      class="settings-disclosure"
      :open="diagnostics"
      @toggle="diagnostics = ($event.target as HTMLDetailsElement).open"
    >
      <summary>Advanced sync diagnostics</summary>
      <Diagnostics v-if="diagnostics" />
    </details>
  </section>
</template>
