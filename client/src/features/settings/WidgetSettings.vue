<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { appUser } from "../../shared/mobile/access";
import WidgetStudio from "./WidgetStudio.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import RowMenu from "../../shared/RowMenu.vue";
import { apiJson } from "../../shared/api";

type Widget = {
  widget: string;
  name: string;
  builtIn: boolean;
  configuration: { bindings: unknown[] };
};
type Grant = {
  widget: string;
  approvedBindings: unknown[];
  development: boolean;
};
type Device = {
  id: string;
  label: string;
  pairedAt: string | null;
  pairExpiresAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  grants: Grant[];
};
type Legacy = {
  id: string;
  label: string;
  widget: string;
  expiresAt: string;
  revokedAt: string | null;
};
const admin = computed(() => appUser.value?.role === "admin");
const tab = ref<"studio" | "devices">(admin.value ? "studio" : "devices");
const devices = ref<Device[]>([]),
  widgets = ref<Widget[]>([]),
  legacy = ref<Legacy[]>([]);
const busy = ref(false),
  error = ref(""),
  notice = ref("");
const pairing = ref(false),
  label = ref("iPhone"),
  selected = ref<string[]>([]),
  enableDevelopment = ref(false);
const pairingCode = ref(""),
  pairExpiresAt = ref(""),
  pairDevice = ref("");
const selectedGrant = ref<Record<string, string>>({});
const status = (device: Device) =>
  device.revokedAt
    ? "Revoked"
    : device.pairedAt
      ? Date.parse(device.expiresAt ?? "") > Date.now()
        ? "Connected"
        : "Expired"
      : Date.parse(device.pairExpiresAt) > Date.now()
        ? "Awaiting pairing"
        : "Expired";
const activeDevices = computed(() =>
  devices.value.filter((d) =>
    ["Connected", "Awaiting pairing"].includes(status(d)),
  ),
);
const historicalDevices = computed(() =>
  devices.value.filter((d) => !activeDevices.value.includes(d)),
);
const activeLegacy = computed(() =>
  legacy.value.filter(
    (c) => !c.revokedAt && Date.parse(c.expiresAt) > Date.now(),
  ),
);
const availableWidgets = computed(() =>
  widgets.value.filter((w) => w.builtIn || admin.value),
);
const pairWidgets = computed(() =>
  availableWidgets.value.filter(
    (w) =>
      selected.value.includes(w.widget) &&
      (w.builtIn || enableDevelopment.value),
  ),
);
const date = (value: string | null) =>
  value ? new Date(value).toLocaleDateString() : "";
const time = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
const widgetFor = (id: string) => widgets.value.find((w) => w.widget === id);
const nameFor = (id: string) => widgetFor(id)?.name ?? id;
const endpoint = "/widgets/devices";
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
}
function needsApproval(grant: Grant) {
  const widget = widgetFor(grant.widget);
  return (
    !!widget &&
    widget.configuration.bindings.some(
      (b) => !grant.approvedBindings.some((a) => canonical(a) === canonical(b)),
    )
  );
}
/** Widgets that wait for the person come first, the others keep their order. */
const sortedGrants = (device: Device) =>
  [...device.grants].sort(
    (a, b) => Number(needsApproval(b)) - Number(needsApproval(a)),
  );
async function refresh() {
  const [library, paired, old] = await Promise.all([
    apiJson<{ widgets: Widget[] }>("/widgets/library", { cache: "no-store" }),
    apiJson<{ devices: Device[] }>(endpoint, { cache: "no-store" }),
    apiJson<{ credentials: Legacy[] }>("/widgets/tokens", {
      cache: "no-store",
    }),
  ]);
  widgets.value = library.widgets;
  devices.value = paired.devices;
  legacy.value = old.credentials;
  if (
    pairDevice.value &&
    devices.value.some((d) => d.id === pairDevice.value && d.pairedAt)
  ) {
    pairingCode.value = "";
    pairDevice.value = "";
    notice.value = "Device paired.";
  }
}
async function task(operation: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await operation();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Request failed.";
  } finally {
    busy.value = false;
  }
}
function load() {
  void task(refresh);
}
function showDevices() {
  tab.value = "devices";
  load();
}
function openPair() {
  pairing.value = true;
  pairingCode.value = "";
  pairDevice.value = "";
  selected.value = availableWidgets.value
    .filter((w) => w.builtIn)
    .map((w) => w.widget);
  enableDevelopment.value = false;
}
function createPair() {
  if (!label.value.trim() || !pairWidgets.value.length) return;
  void task(async () => {
    const result = await apiJson<{
      device: { id: string; pairExpiresAt: string };
      code: string;
    }>(endpoint + "/pair", {
      method: "POST",
      body: JSON.stringify({
        label: label.value.trim(),
        grants: pairWidgets.value.map((w) => ({
          widget: w.widget,
          bindings: w.configuration.bindings,
          development: enableDevelopment.value,
        })),
        confirm: true,
      }),
    });
    pairingCode.value = result.code;
    pairDevice.value = result.device.id;
    pairExpiresAt.value = result.device.pairExpiresAt;
    pairing.value = false;
    await refresh();
  });
}
async function copy(value: string, message: string) {
  try {
    await navigator.clipboard.writeText(value);
    notice.value = message;
  } catch {
    notice.value = "Copy the value manually.";
  }
}
function grant(device: Device, id: string, development: boolean) {
  const widget = widgetFor(id);
  if (!widget) return;
  if (!widget.builtIn && !development) return;
  if (
    !confirm(
      (development ? "Allow trusted published JavaScript and " : "Allow ") +
        "these exact read-only bindings for " +
        device.label +
        "?\n" +
        JSON.stringify(widget.configuration.bindings, null, 2),
    )
  )
    return;
  void task(async () => {
    await apiJson(endpoint + "/" + device.id + "/grants", {
      method: "PUT",
      body: JSON.stringify({
        grant: {
          widget: id,
          bindings: widget.configuration.bindings,
          development,
        },
        confirm: true,
      }),
    });
    selectedGrant.value[device.id] = "";
    await refresh();
  });
}
function remove(device: Device, item: Grant) {
  if (
    !confirm("Remove " + nameFor(item.widget) + " from " + device.label + "?")
  )
    return;
  void task(async () => {
    await apiJson(
      endpoint + "/" + device.id + "/grants/" + encodeURIComponent(item.widget),
      { method: "DELETE" },
    );
    await refresh();
  });
}
function revoke(device: Device) {
  if (
    !confirm(
      "Disconnect " + device.label + " and revoke all its widget access?",
    )
  )
    return;
  void task(async () => {
    await apiJson(endpoint + "/" + device.id, { method: "DELETE" });
    if (pairDevice.value === device.id) {
      pairingCode.value = "";
      pairDevice.value = "";
    }
    await refresh();
  });
}
function revokeLegacy(credential: Legacy) {
  if (
    !confirm(
      "Revoke the old " +
        nameFor(credential.widget) +
        " credential? Its old loader will stop working.",
    )
  )
    return;
  void task(async () => {
    await apiJson("/widgets/tokens/" + credential.id, { method: "DELETE" });
    await refresh();
  });
}
const additions = (device: Device) =>
  availableWidgets.value.filter(
    (w) => !device.grants.some((g) => g.widget === w.widget),
  );
onMounted(load);
</script>
<template>
  <div class="widget-settings">
    <nav v-if="admin" class="widget-settings-tabs" aria-label="Widget settings">
      <button
        type="button"
        :aria-pressed="tab === 'studio'"
        @click="tab = 'studio'"
      >
        Studio
      </button>
      <button
        type="button"
        :aria-pressed="tab === 'devices'"
        @click="showDevices"
      >
        Devices <small>{{ activeDevices.length }}</small>
      </button>
    </nav>
    <WidgetStudio
      v-if="admin"
      v-show="tab === 'studio'"
      @devices="showDevices"
    />
    <section
      v-show="tab === 'devices' || !admin"
      class="dashboard-panel dashboard-inset device-panel"
    >
      <header class="device-heading">
        <div>
          <h2>Devices</h2>
          <p>Pair once. Authorize widgets individually.</p>
        </div>
        <div class="device-actions">
          <button type="button" :disabled="busy" @click="load">
            <AppIcon name="sync" :size="16" /> Refresh
          </button>
          <button
            type="button"
            class="dashboard-primary"
            :disabled="busy || pairing"
            @click="openPair"
          >
            Pair device
          </button>
        </div>
      </header>
      <div class="setup-strip">
        <div>
          <strong>One Scriptable loader</strong
          ><small
            >Import once, then set the widget ID as its Home Screen
            parameter.</small
          >
        </div>
        <a class="module-link" href="/api/widgets/download/loader.js" download
          >Download loader</a
        >
      </div>
      <form v-if="pairing" class="pair-form" @submit.prevent="createPair">
        <label
          >Device name<input
            v-model="label"
            maxlength="80"
            autocomplete="off"
            required
        /></label>
        <div class="pair-grants">
          <strong>Widget access</strong>
          <label
            v-for="widget in availableWidgets"
            :key="widget.widget"
            class="grant-check"
          >
            <input
              v-model="selected"
              type="checkbox"
              :value="widget.widget"
              :disabled="!widget.builtIn && !enableDevelopment"
            />
            <span
              >{{ widget.name
              }}<small
                >{{ widget.widget }} ·
                {{ widget.configuration.bindings.length }} bindings{{
                  widget.builtIn ? "" : " · Development only"
                }}</small
              ></span
            >
          </label>
        </div>
        <label v-if="admin" class="grant-check"
          ><input v-model="enableDevelopment" type="checkbox" /><span
            >Enable development for selected widgets<small
              >Published account JavaScript runs on this trusted device.</small
            ></span
          ></label
        >
        <details class="binding-review">
          <summary>Review exact data access</summary>
          <pre>{{
            JSON.stringify(
              pairWidgets.map((w) => ({
                widget: w.widget,
                bindings: w.configuration.bindings,
              })),
              null,
              2,
            )
          }}</pre>
        </details>
        <div class="device-actions">
          <button
            type="submit"
            class="dashboard-primary"
            :disabled="busy || !pairWidgets.length || !label.trim()"
          >
            Create pairing code</button
          ><button type="button" @click="pairing = false">Cancel</button>
        </div>
      </form>
      <div v-if="pairingCode" class="pair-code">
        <div>
          <strong>Pair in Scriptable</strong
          ><small>One-time code · expires at {{ time(pairExpiresAt) }}</small>
        </div>
        <code>{{ pairingCode.match(/.{1,5}/g)?.join(" ") }}</code>
        <div class="device-actions">
          <button
            type="button"
            class="dashboard-primary"
            @click="copy(pairingCode, 'Pairing code copied.')"
          >
            Copy code</button
          ><button type="button" @click="load">Check pairing</button
          ><button type="button" @click="pairingCode = ''">Hide</button>
        </div>
      </div>
      <InlineNotice v-if="notice">{{ notice }}</InlineNotice>
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <p
        v-if="!activeDevices.length && !busy && !pairing"
        class="empty-devices"
      >
        No paired devices. Pair the iPhone once to get started.
      </p>
      <article
        v-for="device in activeDevices"
        :key="device.id"
        class="device-card"
      >
        <header class="device-name">
          <AppIcon name="phone" :size="22" />
          <div>
            <strong>{{ device.label }}</strong><small
              >{{ status(device) }} ·
              {{
                device.pairedAt
                  ? "Expires " + date(device.expiresAt)
                  : "Code expires " + time(device.pairExpiresAt)
              }}</small
            >
          </div>
        </header>
        <ul v-if="device.grants.length" class="widget-grants">
          <li v-for="item in sortedGrants(device)" :key="item.widget">
            <div class="widget-grant-name">
              <strong>{{ nameFor(item.widget) }}</strong><small
                v-if="needsApproval(item)"
                >Access changed</small
              >
            </div>
            <button
              v-if="needsApproval(item)"
              type="button"
              class="dashboard-primary"
              :aria-label="'Approve changes for ' + nameFor(item.widget)"
              :disabled="busy"
              @click="grant(device, item.widget, item.development)"
            >
              Approve
            </button>
            <span v-else class="widget-grant-channel">{{
              item.development ? "Dev" : "Stable"
            }}</span>
            <RowMenu :label="'Actions for ' + nameFor(item.widget)">
              <button
                type="button"
                @click="copy(item.widget, 'Widget ID copied.')"
              >
                Copy ID
              </button>
              <button
                v-if="admin && widgetFor(item.widget)?.builtIn"
                type="button"
                :disabled="busy"
                @click="grant(device, item.widget, !item.development)"
              >
                {{ item.development ? "Use stable" : "Use development" }}
              </button>
              <button
                type="button"
                class="danger"
                :disabled="busy"
                @click="remove(device, item)"
              >
                Remove
              </button>
            </RowMenu>
          </li>
        </ul>
        <div v-if="additions(device).length" class="add-grant">
          <select
            v-model="selectedGrant[device.id]"
            :aria-label="'Add widget to ' + device.label"
          >
            <option value="">Add widget…</option>
            <option
              v-for="widget in additions(device)"
              :key="widget.widget"
              :value="widget.widget"
            >
              {{ widget.name }}
            </option>
          </select>
          <button
            type="button"
            :disabled="busy || !selectedGrant[device.id]"
            @click="
              grant(
                device,
                selectedGrant[device.id],
                !widgetFor(selectedGrant[device.id])?.builtIn,
              )
            "
          >
            Authorize
          </button>
        </div>
        <button
          type="button"
          class="danger device-disconnect"
          :disabled="busy"
          @click="revoke(device)"
        >
          Disconnect {{ device.label }}
        </button>
      </article>
      <details v-if="activeLegacy.length" class="device-disclosure">
        <summary>
          Previous widget credentials · {{ activeLegacy.length }}
        </summary>
        <p>
          Existing loaders keep working until disconnected. After pairing,
          replace them with the universal loader and revoke the old credentials
          here.
        </p>
        <div v-for="item in activeLegacy" :key="item.id" class="device-grant">
          <div>
            <strong>{{ item.label }} · {{ nameFor(item.widget) }}</strong
            ><small>Expires {{ date(item.expiresAt) }}</small>
          </div>
          <button
            type="button"
            class="danger"
            :disabled="busy"
            @click="revokeLegacy(item)"
          >
            Revoke
          </button>
        </div>
      </details>
      <details v-if="historicalDevices.length" class="device-disclosure">
        <summary>Device history · {{ historicalDevices.length }}</summary>
        <div
          v-for="device in historicalDevices"
          :key="device.id"
          class="device-grant"
        >
          <strong>{{ device.label }}</strong><small>{{ status(device) }}</small>
        </div>
      </details>
      <small class="muted"
        >Active paired devices renew automatically up to one year. Disconnect at
        any time. Changes to data bindings or development access require
        explicit approval.</small
      >
    </section>
  </div>
</template>
<style scoped>
.widget-settings {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.widget-settings-tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  background: var(--panel);
  width: max-content;
  max-width: 100%;
}
.widget-settings-tabs button {
  border: 0;
  min-width: 100px;
  border-radius: calc(var(--control-radius) - 2px);
  padding: 6px 12px;
  color: var(--muted);
}
.widget-settings-tabs button[aria-pressed="true"] {
  background: var(--accent-surface);
  color: var(--text);
  font-weight: 600;
}
.widget-settings-tabs small {
  font-size: 0.75rem;
  color: var(--muted);
  margin-left: 0.3rem;
}
.device-panel {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.device-heading,
.setup-strip,
.device-grant {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.device-heading h2 {
  margin: 0;
}
.device-heading p {
  margin: 3px 0 0;
  font-size: 0.86rem;
}
.device-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.device-actions button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  width: auto;
}
.setup-strip,
.pair-code,
.pair-form,
.device-card {
  border: 1px solid var(--line);
  border-radius: var(--panel-radius);
  padding: 12px;
  min-width: 0;
}
.setup-strip {
  background: var(--panel-hover);
}
.setup-strip > div,
.device-grant > div:first-child,
.device-name > div,
.pair-code > div:first-child {
  min-width: 0;
}
.setup-strip small,
.device-name small,
.device-grant small,
.pair-code small,
.grant-check small {
  display: block;
  color: var(--muted);
  font-size: 0.78rem;
  margin-top: 3px;
  overflow-wrap: anywhere;
}
.device-panel .pair-form {
  max-width: none;
  gap: 12px;
  margin: 0;
}
.pair-grants {
  display: grid;
  gap: 6px;
}
.device-panel .grant-check {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--text);
  font-size: 0.9rem;
}
.grant-check input {
  min-height: 0;
  width: 16px;
  height: 16px;
  margin: 3px 0 0;
  accent-color: var(--accent);
  flex: none;
}
.pair-code {
  display: grid;
  gap: 10px;
}
.pair-code code {
  font-size: clamp(0.85rem, 2.4vw, 1.1rem);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.binding-review pre {
  max-width: 100%;
  overflow: auto;
  max-height: 14rem;
  font-size: 0.78rem;
}
.device-card {
  display: grid;
  gap: 10px;
}
.device-name {
  display: flex;
  align-items: center;
  gap: 10px;
}
.device-grant {
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.device-grant strong {
  font-size: 0.92rem;
}
.device-grant button {
  font-size: 0.8rem;
}
.widget-grants {
  list-style: none;
  margin: 0;
  padding: 0;
}
.widget-grants li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-block-size: 52px;
  border-top: 1px solid var(--line);
}
.widget-grant-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.widget-grant-name strong {
  font-size: 0.92rem;
}
.widget-grant-name small {
  display: block;
  color: var(--warning);
  font-size: 0.78rem;
}
.widget-grants li > .dashboard-primary {
  flex: none;
  width: auto;
  font-size: 0.82rem;
}
.widget-grant-channel {
  color: var(--muted);
  font-size: 0.82rem;
}
.device-disconnect {
  justify-self: start;
  width: auto;
  font-size: 0.86rem;
}
.add-grant {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.add-grant select {
  flex: 1;
  min-width: 0;
  max-width: 100%;
}
.device-disclosure {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.device-disclosure summary,
.binding-review summary {
  cursor: pointer;
  font-size: 0.86rem;
  color: var(--muted);
}
.empty-devices {
  margin: 0;
  padding: 12px 0;
}
@media (max-width: 480px) {
  .widget-settings-tabs {
    width: 100%;
    box-sizing: border-box;
  }
  .widget-settings-tabs button {
    flex: 1;
    min-width: 0;
  }
  .device-heading,
  .device-grant {
    align-items: flex-start;
  }
  .device-card,
  .pair-form,
  .setup-strip {
    padding: 10px;
  }
  .device-actions button {
    font-size: 0.82rem;
  }
}
</style>
