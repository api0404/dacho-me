<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
type State = {
  guide?: { pageId: string; created: boolean } | null;
  guideError?: string | null;
  enabled: boolean;
  connected: boolean;
  oauthAvailable?: boolean;
  connectionMode?: "oauth" | "manual" | null;
  parentId?: string | null;
  revocationWarning?: boolean;
  commandsAvailable: boolean;
  permissions?: {
    sourceId: string | null;
    revision: string | null;
    legacy: boolean;
    selected: string[];
    groups: {
      name: string;
      permissions: { scope: string; label: string; available: boolean }[];
    }[];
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
const oauthCommandConsent = ref(false);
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
type Panel = "overview" | "permissions" | "diagnostics" | "advanced";
const activePanel = ref<Panel>("overview");
const inboxReady = computed(() =>
  Boolean(
    state.value?.enabled &&
    state.value.connected &&
    state.value.commandsAvailable &&
    state.value.commands.ready,
  ),
);
const panels = computed<{ id: Panel; label: string }[]>(() => [
  { id: "overview", label: "Overview" },
  ...(inboxReady.value && state.value?.permissions
    ? [{ id: "permissions" as const, label: "Permissions" }]
    : []),
  ...(inboxReady.value
    ? [{ id: "diagnostics" as const, label: "Diagnostics" }]
    : []),
  { id: "advanced", label: "Advanced" },
]);
const commandStatus = computed(() => {
  const current = state.value;
  if (!current?.commandsAvailable) return "Unavailable";
  if (current.commands.error || current.commands.pending)
    return "Needs attention";
  if (!current.commands.enabled) return "Disabled";
  return current.commands.ready ? "Enabled" : "Setting up";
});
const enabledModules = computed(() => {
  const policy = state.value?.permissions;
  return (
    policy?.groups.filter((group) =>
      group.permissions.some(
        (permission) =>
          permission.available && policy.selected.includes(permission.scope),
      ),
    ).length ?? 0
  );
});
let attemptedDiagnostics = false;
watch([inboxReady, busy], ([ready, isBusy]) => {
  if (!ready) {
    attemptedDiagnostics = false;
    diagnostics.value = null;
  } else if (!isBusy && !attemptedDiagnostics) {
    attemptedDiagnostics = true;
    void run(loadDiagnostics);
  }
});
watch(panels, (available) => {
  if (!available.some((panel) => panel.id === activePanel.value))
    activePanel.value = "overview";
});
const ms = (value: number | null) =>
  value === null ? "—" : Math.round(value) + " ms";
const stamp = (value: string | null) =>
  value ? new Date(value).toLocaleString() : "—";
const selectedScopes = ref<string[]>([]);
watch(
  () => state.value?.permissions,
  (policy) => {
    selectedScopes.value = [...(policy?.selected ?? [])];
  },
  { immediate: true },
);
async function savePermissions() {
  const policy = state.value?.permissions;
  if (!policy?.sourceId) return;
  if (
    !window.confirm(
      "Apply these permissions? Anyone who can edit the private inbox can use the enabled tools. Publishing still requires explicit approval for each change.",
    )
  )
    return;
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
async function connectOAuth() {
  if (
    state.value?.connected &&
    !window.confirm(
      "Authorize the existing private parent page in Notion (select existing pages, not the template). The current inbox and data will be preserved.",
    )
  )
    return;
  await run(async () => {
    const result = await post<{ url: string }>("/oauth/start", {
      consent: true,
      enableCommands: oauthCommandConsent.value,
    });
    const destination = new URL(result.url);
    if (
      destination.origin !== "https://api.notion.com" ||
      destination.pathname !== "/v1/oauth/authorize"
    )
      throw new Error("Unexpected Notion authorization address.");
    window.location.assign(destination.href);
  });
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
    if (state.value.revocationWarning)
      message.value =
        "Disconnected locally. Remove the dacho.me connection in Notion to revoke remote access.";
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
onMounted(async () => {
  const url = new URL(window.location.href);
  const outcome = url.searchParams.get("notionOAuth");
  if (outcome) {
    url.searchParams.delete("notionOAuth");
    window.history.replaceState(window.history.state, "", url);
  }
  await run(load);
  if (!outcome) return;
  if (outcome === "success") message.value = "Notion authorization completed.";
  else if (outcome === "setup")
    message.value =
      "Notion connected. Review the guide and command inbox below to complete setup.";
  else if (outcome === "denied")
    message.value = "Notion authorization cancelled.";
  else if (outcome === "template")
    error.value =
      "For a new connection, choose Duplicate template in Notion and try again.";
  else if (outcome === "workspace" || outcome === "parent")
    error.value =
      "Select the existing private parent page in its original workspace.";
  else
    error.value =
      "Notion authorization could not be completed. Check the selected page and retry.";
});
</script>
<template>
  <section class="dashboard-panel dashboard-inset notion-settings">
    <div class="notion-header">
      <div>
        <h2>Notion integration</h2>
        <p>Manage Notion access to dacho.me and monitor command processing.</p>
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
    <p v-if="!state && !error" role="status">Loading…</p>
    <button
      v-else-if="!state"
      type="button"
      :disabled="busy"
      @click="run(load)"
    >
      Retry connection status
    </button>
    <div v-else-if="!state.enabled" class="notion-pane">
      <p>Notion adapter is not enabled on this server.</p>
      <button
        v-if="state.connected"
        type="button"
        class="danger"
        :disabled="busy"
        @click="disconnect"
      >
        Disconnect
      </button>
    </div>
    <template v-else-if="!state.connected">
      <section v-if="state.oauthAvailable" class="notion-panel">
        <h3>Connect Notion</h3>
        <p>
          Authorize dacho.me in Notion and choose Duplicate template to create
          your dedicated private workspace page. The assistant guide is created
          automatically.
        </p>
        <label v-if="state.commandsAvailable" class="check">
          <input v-model="oauthCommandConsent" type="checkbox" />
          Enable the private Command Inbox and authorize permitted reads and
          writes. Anyone who can edit that inbox can submit commands as this
          account.
        </label>
        <button type="button" :disabled="busy" @click="connectOAuth">
          Connect Notion
        </button>
      </section>
      <details :open="!state.oauthAvailable">
        <summary>Manual connection</summary>
        <form @submit.prevent="connect">
          <p>
            <label
              >Integration token
              <input
                v-model="token"
                type="password"
                autocomplete="off"
                required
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
      </details>
    </template>
    <template v-else>
      <nav class="notion-navigation" aria-label="Notion integration settings">
        <button
          v-for="panel in panels"
          :key="panel.id"
          type="button"
          :aria-pressed="activePanel === panel.id"
          :class="{ active: activePanel === panel.id }"
          @click="activePanel = panel.id"
        >
          {{ panel.label }}
        </button>
      </nav>
      <div v-show="activePanel === 'overview'" class="notion-pane">
        <div class="notion-overview-grid">
          <div class="notion-stat">
            <small>Command Inbox</small><strong>{{ commandStatus }}</strong>
          </div>
          <div class="notion-stat">
            <small>Last successful poll</small
            ><strong>{{
              stamp(diagnostics?.connection.lastPoll ?? null)
            }}</strong>
          </div>
          <div class="notion-stat">
            <small>Successful attempts · 7 days</small
            ><strong>{{ diagnostics?.summary.success ?? "—" }}</strong
            ><small v-if="diagnostics"
              >{{ diagnostics.summary.errors }} failed ·
              {{ diagnostics.summary.partial }} partial</small
            >
          </div>
          <div class="notion-stat">
            <small>Tool access</small
            ><strong>{{
              inboxReady && state.permissions
                ? enabledModules + " active modules"
                : "—"
            }}</strong
            ><button
              v-if="inboxReady && state.permissions"
              type="button"
              class="notion-text-action"
              @click="activePanel = 'permissions'"
            >
              Manage permissions
            </button>
          </div>
        </div>
        <div v-if="inboxReady && !diagnostics" class="notion-section-head">
          <p v-if="busy" role="status">Loading integration activity…</p>
          <p v-else>Integration activity is not available yet.</p>
          <button type="button" :disabled="busy" @click="run(loadDiagnostics)">
            Refresh activity
          </button>
        </div>
        <section class="notion-panel">
          <h3 class="notion-eyebrow">Workspace resources</h3>
          <div class="notion-section-head">
            <div>
              <h3>LLM documentation</h3>
              <p>
                Find the START HERE guide for AI assistants and available tools.
                Existing guides are preserved.
              </p>
              <p v-if="guideWarning" role="status">{{ guideWarning }}</p>
              <p v-if="guidePage">
                <a
                  :href="
                    'https://www.notion.so/' + guidePage.replaceAll('-', '')
                  "
                  target="_blank"
                  rel="noopener noreferrer"
                  >Open LLM guide</a
                >
              </p>
            </div>
            <button type="button" :disabled="busy" @click="ensureGuide">
              Find or create guide
            </button>
          </div>

          <div v-if="state.commandsAvailable" class="notion-inbox">
            <div class="notion-section-head">
              <h3>Command Inbox</h3>
              <span
                class="notion-status"
                :class="{ paused: commandStatus !== 'Enabled' }"
                >{{ commandStatus }}</span
              >
            </div>
            <p>
              Anyone with edit access to the inbox can submit permitted commands
              as this account. Use a private page. Only explicit submitted JSON
              commands are processed.
            </p>
            <p v-if="state.commands.error" role="alert">
              {{ state.commands.error }}
            </p>
            <template v-if="state.commands.pending"
              ><p>
                <label
                  >Inbox database ID <input v-model="repairDatabase"
                /></label>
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
              {{
                state.commands.enabled ? "Disable commands" : "Enable commands"
              }}
            </button>
          </div>
          <p v-else>Command access is not available on this server.</p>
        </section>
      </div>
      <form
        v-if="inboxReady && state.permissions"
        v-show="activePanel === 'permissions'"
        class="notion-permissions"
        @submit.prevent="savePermissions"
      >
        <div class="notion-panel-heading">
          <h3>Tool permissions</h3>
          <span>{{ enabledModules }} active modules</span>
        </div>
        <p>
          Choose which actions the connected Notion workspace may perform.
          Module access and these permissions are checked on every command.
        </p>
        <p v-if="state.permissions.legacy">
          Existing permissions are preserved until you save your own
          configuration.
        </p>
        <div
          class="permission-group"
          v-for="group in state.permissions.groups"
          :key="group.name"
        >
          <strong>{{ group.name }}</strong>
          <div class="permission-options">
            <label
              v-for="permission in group.permissions"
              :key="permission.scope"
              class="check"
            >
              <input
                v-model="selectedScopes"
                type="checkbox"
                :value="permission.scope"
                :disabled="busy || !permission.available"
              />
              <span
                >{{ permission.label
                }}<small v-if="!permission.available">
                  (module unavailable)</small
                ></span
              >
            </label>
          </div>
        </div>
        <p class="notion-security-note">
          Private journal, location and digital activity data can leave dacho.me
          when requested. Publishing and live edits require separate permission
          and explicit approval.
        </p>
        <div class="actions">
          <button type="submit" :disabled="busy || !state.permissions.sourceId">
            Save permissions</button
          ><button
            type="button"
            :disabled="busy"
            @click="selectedScopes = [...(state.permissions?.selected ?? [])]"
          >
            Reset changes
          </button>
        </div>
      </form>

      <section
        v-if="inboxReady"
        v-show="activePanel === 'diagnostics'"
        class="notion-pane"
      >
        <div class="notion-section-head">
          <div>
            <h3>Command diagnostics</h3>
            <p>Processing activity, latency and connection health.</p>
          </div>
          <button type="button" :disabled="busy" @click="run(loadDiagnostics)">
            Refresh diagnostics
          </button>
        </div>
        <p v-if="!diagnostics">
          {{ busy ? "Loading diagnostics…" : "No diagnostics loaded." }}
        </p>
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
          <h3>Activity by tool</h3>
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
          <h3>Daily activity</h3>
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
        </template>
      </section>
      <section v-show="activePanel === 'advanced'" class="notion-pane">
        <div class="notion-panel">
          <h3>Connection maintenance</h3>
          <div v-if="state.oauthAvailable" class="notion-section-head">
            <div>
              <h3>
                {{
                  state.connectionMode === "oauth"
                    ? "Notion authorization"
                    : "Switch to Notion OAuth"
                }}
              </h3>
              <p>
                Choose Select pages in Notion and authorize the existing private
                parent. Your command inbox and permissions stay unchanged.
              </p>
              <a
                v-if="state.parentId"
                :href="
                  'https://www.notion.so/' + state.parentId.replaceAll('-', '')
                "
                target="_blank"
                rel="noopener noreferrer"
                >Open existing parent page</a
              >
            </div>
            <button type="button" :disabled="busy" @click="connectOAuth">
              {{
                state.connectionMode === "oauth"
                  ? "Reconnect Notion"
                  : "Switch to OAuth"
              }}
            </button>
          </div>
          <details
            v-if="state.connectionMode !== 'oauth'"
            class="notion-maintenance"
          >
            <summary>Replace integration token</summary>
            <p>Update the credential without disconnecting the workspace.</p>
            <form @submit.prevent="rotate">
              <input
                v-model="token"
                type="password"
                autocomplete="off"
                required
                aria-label="New integration token"
              /><button :disabled="busy" type="submit">Replace token</button>
            </form>
          </details>

          <div v-if="inboxReady" class="notion-section-head">
            <div>
              <h3>Inbox schema</h3>
              <p>
                Add missing operational properties without removing existing
                properties.
              </p>
            </div>
            <button type="button" :disabled="busy" @click="ensureDiagnostics">
              Update inbox properties
            </button>
          </div>
        </div>
        <div v-if="inboxReady" class="notion-panel">
          <template v-if="diagnostics">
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
          <template v-else>
            <h3>Command retention</h3>
            <button
              type="button"
              :disabled="busy"
              @click="run(loadDiagnostics)"
            >
              Load retention settings
            </button>
          </template>
        </div>
        <div class="notion-panel notion-disconnect">
          <h3>Disconnect workspace</h3>
          <p>
            Disconnecting stops command processing and removes the local
            connection. Existing Notion pages remain.
          </p>
          <button
            type="button"
            class="danger"
            :disabled="busy"
            @click="disconnect"
          >
            Disconnect
          </button>
        </div>
      </section>
    </template>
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
  accent-color: var(--accent);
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
.notion-permissions {
  display: grid;
  gap: 12px;
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.permission-group {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) minmax(0, 2fr);
  gap: 12px;
  border-bottom: 1px solid var(--line);
}
.permission-group strong {
  font-size: 0.88rem;
  font-weight: 600;
}
.permission-options {
  font-size: 0.85rem;
}
.permission-options small {
  color: var(--muted);
}
.notion-permissions button {
  justify-self: start;
}
@media (max-width: 520px) {
  .permission-group {
    grid-template-columns: 1fr;
    gap: 6px;
  }
}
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

.notion-navigation {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(115px, 100%), 1fr));
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.notion-navigation button {
  min-height: 40px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted);
}
.notion-navigation button.active {
  border-color: var(--accent-border);
  color: var(--accent);
  background: var(--accent-surface);
  font-weight: 600;
}
.notion-pane,
.notion-panel,
.notion-inbox,
.notion-permissions {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.notion-panel {
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.notion-overview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.notion-stat {
  display: grid;
  align-content: start;
  gap: 6px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.notion-stat small,
.notion-panel-heading span {
  color: var(--muted);
  font-size: 0.78rem;
}
.notion-stat strong {
  font-size: 1.05rem;
  overflow-wrap: anywhere;
}
.notion-stat .notion-text-action {
  justify-self: start;
  padding: 0;
  min-height: 32px;
  border: 0;
  background: transparent;
  text-decoration: underline;
}
.notion-settings .notion-eyebrow {
  color: var(--muted);
  font-size: 0.78rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.notion-inbox {
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
.notion-inbox > button,
.notion-pane > button,
.notion-panel > button {
  justify-self: start;
}
.notion-panel-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.notion-permissions {
  border: 0;
  padding: 0;
}
.permission-group {
  align-items: start;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.permission-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(145px, 100%), 1fr));
  gap: 10px 16px;
}
.notion-security-note {
  padding: 12px;
  border-left: 2px solid var(--muted);
}
.notion-maintenance form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.notion-maintenance form input {
  flex: 1 1 180px;
}
@media (max-width: 520px) {
  .notion-navigation {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .notion-stat,
  .notion-panel {
    padding: 12px;
  }
}
@media (max-width: 340px) {
  .notion-overview-grid {
    grid-template-columns: 1fr;
  }
}
</style>
