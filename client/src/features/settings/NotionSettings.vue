<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
type State = {
  guide?: { pageId: string; created: boolean } | null;
  guideError?: string | null;
  enabled: boolean;
  connected: boolean;
  commandsAvailable: boolean;
  permissions?: {
    sourceId: string | null;
    revision: string | null;
    legacy: boolean;
    selected: string[];
    groups: { name: string; permissions: { scope: string; label: string; available: boolean }[] }[];
  };
  commands: {
    enabled: boolean;
    ready: boolean;
    pending: boolean;
    error: string | null;
  };
};
const state = ref<State | null>(null),
  busy = ref(false),
  error = ref(""),
  message = ref("");
const token = ref(""),
  parentId = ref(""),
  consent = ref(false);
const guidePage = ref<string | null>(null),
  guideWarning = ref("");
const commandConsent = ref(false),
  repairDatabase = ref(""),
  repairSource = ref("");
type Metrics = {
  attempts: number;
  success: number;
  partial: number;
  errors: number;
  replays: number;
  webhooks: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  ackP50: number | null;
};
type Diagnostics = {
  connection: {
    lastPoll: string | null;
    lastWebhook: string | null;
    nextPoll: string | null;
    retryNotBefore: string | null;
    rateLimits: number;
    readDays: number | null;
    writeDays: number | null;
    errorDays: number | null;
  };
  summary: Metrics;
  tools: (Metrics & { action: string })[];
  daily: (Metrics & { day: string })[];
  hourly: (Metrics & { hour: string })[];
  errors: { code: number | null; status: string; count: number }[];
  native: {
    action: string;
    attempts: number;
    success: number;
    p50: number | null;
    p95: number | null;
    p99: number | null;
  }[];
};
const diagnostics = ref<Diagnostics | null>(null),
  retentionEnabled = ref(false),
  readDays = ref(1),
  writeDays = ref(7),
  errorDays = ref(30);
async function loadDiagnostics() {
  diagnostics.value = await apiJson<Diagnostics>(
    "/notion-adapter/diagnostics",
    { cache: "no-store" },
  );
  const c = diagnostics.value.connection;
  retentionEnabled.value = c.readDays !== null;
  readDays.value = c.readDays ?? 1;
  writeDays.value = c.writeDays ?? 7;
  errorDays.value = c.errorDays ?? 30;
}
async function ensureDiagnostics() {
  await run(async () => {
    await post("/diagnostics/schema", {});
    await loadDiagnostics();
    message.value = "Inbox diagnostics properties are ready.";
  });
}
async function setRetention() {
  if (
    retentionEnabled.value &&
    !window.confirm(
      "Automatically move completed, unchanged command pages to Notion Trash after the selected periods?",
    )
  )
    return;
  await run(async () => {
    await post("/diagnostics/retention", {
      enabled: retentionEnabled.value,
      confirm: true,
      readDays: readDays.value,
      writeDays: writeDays.value,
      errorDays: errorDays.value,
    });
    await loadDiagnostics();
    message.value = "Retention settings saved.";
  });
}
function toggleDiagnostics(event: Event) {
  if ((event.target as HTMLDetailsElement).open && !diagnostics.value)
    void run(loadDiagnostics);
}
const ms = (value: number | null) =>
  value === null ? "—" : Math.round(value) + " ms";
const stamp = (value: string | null) =>
  value ? new Date(value).toLocaleString() : "—";
const selectedScopes = ref<string[]>([]);
watch(() => state.value?.permissions, policy => {
  selectedScopes.value = [...(policy?.selected ?? [])];
}, { immediate: true });
async function savePermissions() {
  const policy = state.value?.permissions;
  if (!policy?.sourceId) return;
  if (!window.confirm("Apply these permissions? Anyone who can edit the private inbox can use the enabled tools. Publishing still requires explicit approval for each change.")) return;
  await run(async () => {
    state.value = await post<State>("/permissions", {
      sourceId: policy.sourceId,
      expectedRevision: policy.revision,
      scopes: selectedScopes.value,
      consent: true,
    });
    message.value = "Tool permissions saved.";
  });
}
async function load() {
  state.value = await apiJson<State>("/notion-adapter", { cache: "no-store" });
}
async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    await action();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Request failed.";
    if (state.value) await load().catch(() => {});
  } finally {
    busy.value = false;
  }
}
function post<T>(path: string, body: unknown) {
  return apiJson<T>("/notion-adapter" + path, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
function captureGuide(result: State) {
  guidePage.value = result.guide?.pageId ?? null;
  guideWarning.value = result.guideError ?? "";
}
async function connect() {
  await run(async () => {
    try {
      state.value = await post<State>("/connect", {
        token: token.value,
        parentId: parentId.value,
        consent: consent.value,
      });
      captureGuide(state.value);
    } finally {
      token.value = "";
    }
  });
}
async function ensureGuide() {
  await run(async () => {
    state.value = await post<State>("/guide", {});
    captureGuide(state.value);
    message.value = state.value.guide?.created
      ? "LLM guide created."
      : "Existing LLM guide found.";
  });
}
async function disconnect() {
  if (!window.confirm("Disconnect? Existing Notion command pages remain."))
    return;
  await run(async () => {
    state.value = await apiJson<State>("/notion-adapter/connect", {
      method: "DELETE",
    });
    guidePage.value = null;
    guideWarning.value = "";
  });
}
async function commandToggle() {
  await run(async () => {
    state.value = await post<State>("/commands", {
      enabled: !state.value?.commands.enabled,
      consent: commandConsent.value,
    });
  });
}
async function rotate() {
  await run(async () => {
    try {
      state.value = await post<State>("/rotate", { token: token.value });
    } finally {
      token.value = "";
    }
  });
}
async function repairCommands() {
  if (!window.confirm("Recover the dedicated command inbox?")) return;
  await run(async () => {
    state.value = await post<State>("/commands/repair", {
      confirm: true,
      databaseId: repairDatabase.value,
      sourceId: repairSource.value,
    });
  });
}
onMounted(() => {
  void run(load);
});
</script>
<template>
  <section class="dashboard-panel dashboard-inset notion-settings">
    <div class="notion-header">
      <div>
        <h2>Notion adapter</h2>
        <p>
          Use the private Command Inbox to read and write live tracker data.
          PostgreSQL remains authoritative.
        </p>
      </div>
      <span
        v-if="state?.connected"
        class="notion-status"
        :class="{ paused: !state.enabled }"
        >{{ state.enabled ? "Connected" : "Paused" }}</span
      >
    </div>
    <p v-if="error" class="inline-notice" data-tone="error" role="alert">
      {{ error }}
    </p>
    <p v-if="message" class="inline-notice" role="status">{{ message }}</p>
    <p v-if="!state">Loading…</p>
    <p v-else-if="!state.enabled">
      Notion adapter is not enabled on this server.
    </p>
    <template v-else-if="!state.connected">
      <form @submit.prevent="connect">
        <p>
          <label
            >Integration token
            <input v-model="token" type="password" autocomplete="off" required
          /></label>
        </p>
        <p>
          <label
            >Dedicated parent page ID <input v-model="parentId" required
          /></label>
        </p>
        <p>
          <label class="check"
            ><input v-model="consent" type="checkbox" required /> I authorize
            this connection to Notion. Command access is authorized
            separately.</label
          >
        </p>
        <button type="submit" :disabled="busy || !consent">Connect</button>
      </form>
    </template>
    <template v-else>
      <div class="notion-section-head">
        <div>
          <h3>LLM documentation</h3>
          <p>
            Setup creates a START HERE guide in the dedicated Notion parent.
            Existing guides are preserved.
          </p>
          <p v-if="guideWarning" role="status">{{ guideWarning }}</p>
          <p v-if="guidePage">
            <a
              :href="'https://www.notion.so/' + guidePage.replaceAll('-', '')"
              target="_blank"
              rel="noopener noreferrer"
              >Open LLM guide</a
            >
          </p>
        </div>
        <button type="button" :disabled="busy" @click="ensureGuide">
          Ensure LLM guide
        </button>
      </div>
      <details class="settings-disclosure notion-advanced">
        <summary>Rotate integration token</summary>
        <form @submit.prevent="rotate">
          <input
            v-model="token"
            type="password"
            autocomplete="off"
            required
            aria-label="New integration token"
          /><button :disabled="busy" type="submit">Rotate token</button>
        </form>
      </details>
      <template v-if="state.commandsAvailable">
        <h3>Command Inbox</h3>
        <p>
          Anyone with edit access to the inbox can submit permitted commands as
          this account. Use a private page. Only explicit submitted JSON
          commands are processed.
        </p>
        <p v-if="state.commands.error" role="alert">
          {{ state.commands.error }}
        </p>
        <template v-if="state.commands.pending"
          ><p>
            <label>Inbox database ID <input v-model="repairDatabase" /></label>
          </p>
          <p>
            <label>Inbox source ID <input v-model="repairSource" /></label>
          </p>
          <button :disabled="busy" type="button" @click="repairCommands">
            Repair inbox
          </button></template
        >
        <p v-if="!state.commands.enabled">
          <label class="check"
            ><input v-model="commandConsent" type="checkbox" /> I authorize
            permitted reads and writes from this private inbox.</label
          >
        </p>
        <button
          :disabled="busy || (!state.commands.enabled && !commandConsent)"
          type="button"
          @click="commandToggle"
        >
          {{ state.commands.enabled ? "Disable commands" : "Enable commands" }}
        </button>
        <form v-if="state.commands.ready && state.permissions" class="notion-permissions" @submit.prevent="savePermissions">
          <h3>Tool permissions</h3>
          <p>Choose which actions the connected Notion workspace may perform. Module access and these permissions are checked on every command.</p>
          <p v-if="state.permissions.legacy">Existing permissions are preserved until you save your own configuration.</p>
          <div class="permission-group" v-for="group in state.permissions.groups" :key="group.name">
            <strong>{{ group.name }}</strong>
            <div class="permission-options">
              <label v-for="permission in group.permissions" :key="permission.scope" class="check">
                <input v-model="selectedScopes" type="checkbox" :value="permission.scope" :disabled="busy || !permission.available" />
                <span>{{ permission.label }}<small v-if="!permission.available"> (module unavailable)</small></span>
              </label>
            </div>
          </div>
          <p>Private journal, location and digital activity data can leave dacho.me when requested. Publishing and live edits require separate permission and explicit approval.</p>
          <button type="submit" :disabled="busy">Save tool permissions</button>
        </form>
        <details
          v-if="state.commands.ready"
          class="settings-disclosure notion-advanced"
          @toggle="toggleDiagnostics"
        >
          <summary>Command diagnostics</summary>
          <div class="actions">
            <button
              type="button"
              :disabled="busy"
              @click="run(loadDiagnostics)"
            >
              Refresh diagnostics</button
            ><button type="button" :disabled="busy" @click="ensureDiagnostics">
              Upgrade inbox properties
            </button>
          </div>
          <template v-if="diagnostics">
            <p>
              Last 7 days · processing attempts, not unique requests. Execution
              excludes Notion network and acknowledgement.
            </p>
            <div class="diagnostic-grid">
              <div>
                <small>Attempts</small
                ><strong>{{ diagnostics.summary.attempts }}</strong>
              </div>
              <div>
                <small>Success / partial / errors</small
                ><strong
                  >{{ diagnostics.summary.success }} /
                  {{ diagnostics.summary.partial }} /
                  {{ diagnostics.summary.errors }}</strong
                >
              </div>
              <div>
                <small>Execution P50 / P95 / P99</small
                ><strong
                  >{{ ms(diagnostics.summary.p50) }} /
                  {{ ms(diagnostics.summary.p95) }} /
                  {{ ms(diagnostics.summary.p99) }}</strong
                >
              </div>
              <div>
                <small>Acknowledgement P50</small
                ><strong>{{ ms(diagnostics.summary.ackP50) }}</strong>
              </div>
              <div>
                <small>Webhook / replay attempts</small
                ><strong
                  >{{ diagnostics.summary.webhooks }} /
                  {{ diagnostics.summary.replays }}</strong
                >
              </div>
              <div>
                <small>Rate limits (connection lifetime)</small
                ><strong>{{ diagnostics.connection.rateLimits }}</strong>
              </div>
            </div>
            <p>
              Last successful poll:
              {{ stamp(diagnostics.connection.lastPoll) }} · Next poll:
              {{ stamp(diagnostics.connection.nextPoll) }}
            </p>
            <p>
              Last webhook dispatch:
              {{ stamp(diagnostics.connection.lastWebhook) }} · Retry after:
              {{ stamp(diagnostics.connection.retryNotBefore) }}
            </p>
            <div class="diagnostic-table">
              <table>
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th>Attempts</th>
                    <th>Errors</th>
                    <th>P95</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="tool in diagnostics.tools" :key="tool.action">
                    <td>{{ tool.action }}</td>
                    <td>{{ tool.attempts }}</td>
                    <td>{{ tool.errors }}</td>
                    <td>{{ ms(tool.p95) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="diagnostic-table">
              <table>
                <thead>
                  <tr>
                    <th>Day (UTC)</th>
                    <th>Attempts</th>
                    <th>Errors</th>
                    <th>P95</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="day in diagnostics.daily" :key="day.day">
                    <td>{{ day.day }}</td>
                    <td>{{ day.attempts }}</td>
                    <td>{{ day.errors }}</td>
                    <td>{{ ms(day.p95) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <details>
              <summary>Hourly activity (last 24 hours, UTC)</summary>
              <div class="diagnostic-table">
                <table>
                  <thead>
                    <tr>
                      <th>Hour</th>
                      <th>Attempts</th>
                      <th>Errors</th>
                      <th>P95</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="hour in diagnostics.hourly" :key="hour.hour">
                      <td>{{ hour.hour }}</td>
                      <td>{{ hour.attempts }}</td>
                      <td>{{ hour.errors }}</td>
                      <td>{{ ms(hour.p95) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </details>
            <details>
              <summary>Error breakdown</summary>
              <div class="diagnostic-table">
                <table>
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>Code</th>
                      <th>Attempts</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="entry in diagnostics.errors"
                      :key="entry.status + entry.code"
                    >
                      <td>{{ entry.status }}</td>
                      <td>{{ entry.code ?? "—" }}</td>
                      <td>{{ entry.count }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </details>
            <details>
              <summary>Native MCP comparison (last 7 days)</summary>
              <p>
                Server execution by tool only. Native callback excludes SDK
                validation; Notion includes receipt handling. Neither includes
                client or network time.
              </p>
              <div class="diagnostic-table">
                <table>
                  <thead>
                    <tr>
                      <th>Tool</th>
                      <th>Native calls</th>
                      <th>Native P50</th>
                      <th>Notion P50</th>
                      <th>Native P95</th>
                      <th>Notion P95</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="entry in diagnostics.native" :key="entry.action">
                      <td>{{ entry.action }}</td>
                      <td>{{ entry.attempts }}</td>
                      <td>{{ ms(entry.p50) }}</td>
                      <td>
                        {{
                          ms(
                            diagnostics.tools.find(
                              (tool) => tool.action === entry.action,
                            )?.p50 ?? null,
                          )
                        }}
                      </td>
                      <td>{{ ms(entry.p95) }}</td>
                      <td>
                        {{
                          ms(
                            diagnostics.tools.find(
                              (tool) => tool.action === entry.action,
                            )?.p95 ?? null,
                          )
                        }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </details>
            <h3>Command retention</h3>
            <p>
              Only completed commands observed by this release with unchanged
              arguments and result are eligible. PostgreSQL receipts are
              retained separately.
            </p>
            <form @submit.prevent="setRetention">
              <p>
                <label class="check"
                  ><input v-model="retentionEnabled" type="checkbox" />
                  Automatically move eligible commands to Notion Trash</label
                >
              </p>
              <div v-if="retentionEnabled" class="diagnostic-grid">
                <label
                  >Read days<input
                    v-model.number="readDays"
                    type="number"
                    min="1"
                    max="365"
                    required
                /></label>
                <label
                  >Write days<input
                    v-model.number="writeDays"
                    type="number"
                    min="1"
                    max="365"
                    required
                /></label>
                <label
                  >Error / partial days<input
                    v-model.number="errorDays"
                    type="number"
                    min="1"
                    max="365"
                    required
                /></label>
              </div>
              <button type="submit" :disabled="busy">Save retention</button>
            </form>
          </template>
        </details>
      </template>
    </template>
    <div v-if="state?.connected" class="notion-footer">
      <p>
        Disconnecting stops command processing and removes the local connection.
        Existing Notion pages remain.
      </p>
      <button type="button" class="danger" :disabled="busy" @click="disconnect">
        Disconnect
      </button>
    </div>
  </section>
</template>

<style scoped>
.notion-settings {
  display: grid;
  gap: 16px;
  min-width: 0;
}
.notion-settings :where(h2, h3, p) {
  margin: 0;
}
.notion-settings p {
  font-size: 0.88rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.notion-settings h3 {
  font-size: 0.95rem;
  font-weight: 600;
}
.notion-header,
.notion-section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.notion-header > div,
.notion-section-head > div {
  min-width: 0;
  flex: 1 1 200px;
  display: grid;
  gap: 4px;
}
.notion-status {
  color: var(--success);
  font-size: 0.82rem;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.notion-status.paused {
  color: var(--muted);
}
.notion-settings .check {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  color: var(--text);
  line-height: 1.4;
}
.notion-settings input[type="checkbox"] {
  appearance: auto;
  width: 17px;
  height: 17px;
  min-height: 0;
  padding: 0;
  margin: 2px 0 0;
  flex: 0 0 17px;
  accent-color: var(--check-accent);
}
.notion-settings :where(input:not([type="checkbox"]), select) {
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.notion-settings button {
  max-width: 100%;
  white-space: normal;
}
.notion-settings .actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.notion-advanced,
.notion-footer {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.notion-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.notion-footer p {
  flex: 1 1 220px;
}
.notion-settings form {
  max-width: 100%;
}
.notion-settings form > p {
  display: grid;
  gap: 6px;
}
.notion-settings form > p > label:not(.check) {
  display: grid;
  gap: 6px;
}
.notion-settings :where(details > summary) {
  margin-bottom: 8px;
}
.notion-permissions { display: grid; gap: 12px; border-top: 1px solid var(--line); padding-top: 16px; }
.permission-group { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(0, 2fr); gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
.permission-group strong { font-size: .88rem; font-weight: 600; }
.permission-options { display: flex; flex-wrap: wrap; gap: 8px 16px; font-size: .85rem; }
.permission-options small { color: var(--muted); }
.notion-permissions button { justify-self: start; }
@media (max-width: 520px) { .permission-group { grid-template-columns: 1fr; gap: 6px; } }
.diagnostic-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
  gap: 8px;
  margin: 12px 0;
}
.diagnostic-grid > div,
.diagnostic-grid > label {
  display: grid;
  gap: 4px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  min-width: 0;
}
.diagnostic-grid small {
  color: var(--muted);
}
.diagnostic-grid strong {
  font-size: 0.92rem;
  overflow-wrap: anywhere;
}
.diagnostic-table {
  overflow-x: auto;
  margin: 10px 0;
}
.diagnostic-table table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
}
.diagnostic-table th,
.diagnostic-table td {
  text-align: left;
  padding: 6px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
</style>
