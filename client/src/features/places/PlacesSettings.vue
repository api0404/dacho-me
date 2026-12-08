<script setup lang="ts">
import { onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import PlacesDisclosure from "./PlacesDisclosure.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import type { Config, Device, Settings } from "./model";
import { coordinate, stampLabel, defaultReconstruction } from "./model";

const props = defineProps<{ config: Config }>();
const emit = defineEmits<{ refresh: [] }>();
type Credentials = { device: Device; configuration: { username: string; password: string; url: string; deviceId: string; tid: string; monitoring: number } };
const setup = ref<Credentials>();
const name = ref("");
const tracker = ref("");
const sourceKind = ref<Device["sourceKind"]>("owntracks");
const linkedDeviceId = ref("");
const detailed = ref(false), bundleZones = ref(false);
const busy = ref(false), error = ref(""), notice = ref("");
const persisted = ref(props.config.settings);
watch(() => props.config.settings, value => { persisted.value = value; });
const timezone = ref(props.config.settings.timezone);
const streetMap = ref(props.config.settings.streetMap);
const retentionDays = ref<number | "">(props.config.settings.retentionDays ?? "");
const reconstruction = ref({ ...defaultReconstruction, ...props.config.settings.reconstruction });
const from = ref(props.config.today), to = ref(props.config.today);
const deletion = ref<"range" | "all">();
const devices = ref(props.config.devices);
const linkTargets = (id?: string) => devices.value.filter(device => device.id !== id && device.sourceKind === "owntracks" && !device.revokedAt);
const regionCount = () => props.config.zones.filter(zone => zone.sync && zone.enabled).length;
function lastReport(device: Device) {
  if (!device.lastReceived) return "No reports yet";
  const minutes = Math.max(0, Math.floor((Date.now() - device.lastReceived) / 60_000));
  return minutes < 1 ? "Last report just now" : minutes < 60 ? "Last report " + minutes + " min ago" :
    "Last report " + stampLabel(device.lastReceived, props.config.settings.timezone);
}
function geofenceStatus(device: Device) {
  if (!device.syncEnabled) return "Off";
  if (device.syncRequested) return "Pending · next report";
  if (device.syncRemovals) return "Outdated regions to remove";
  if (device.syncVerified) return "Verified · " + stampLabel(device.syncVerified, props.config.settings.timezone);
  if (device.syncSent) return "Sent · awaiting verification";
  return "Not yet verified";
}
watch(() => props.config.devices, value => { devices.value = value; });
let timer: ReturnType<typeof setInterval> | undefined;
async function refreshDevices() {
  if (document.visibilityState === "hidden" || busy.value) return;
  try { devices.value = (await apiJson<{ devices: Device[] }>("/places/devices", { cache: "no-store" })).devices; }
  catch { /* The manual status action reports failures. */ }
}
onMounted(() => { timer = setInterval(() => { void refreshDevices(); }, 12000); });
onDeactivated(() => { setup.value = undefined; });
onUnmounted(() => { clearInterval(timer); setup.value = undefined; });

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; error.value = ""; notice.value = "";
  try { await action(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "The request could not be completed."; }
  finally { busy.value = false; }
}
const json = (method: string, value?: unknown) => ({ method, ...(value === undefined ? {} : { body: JSON.stringify(value) }), cache: "no-store" as const });
async function connect() {
  await run(async () => {
    setup.value = await apiJson<Credentials>("/places/devices?detailed=" + detailed.value, json("POST", {
      name: name.value, tracker: tracker.value, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      sourceKind: sourceKind.value, linkedDeviceId: sourceKind.value === "shortcut" ? linkedDeviceId.value || null : null,
      sync: sourceKind.value === "owntracks" && bundleZones.value,
    }));
    name.value = ""; tracker.value = ""; sourceKind.value = "owntracks"; linkedDeviceId.value = "";
    emit("refresh");
  });
}
async function saveSource(device: Device, kind: Device["sourceKind"], linked: string | null) {
  await run(async () => {
    const next = await apiJson<Device>(`/places/devices/${device.id}/source`, json("PUT", { sourceKind: kind, linkedDeviceId: kind === "shortcut" ? linked : null }));
    devices.value = devices.value.map(item => item.id === next.id ? next : item);
    notice.value = "Location source saved.";
    emit("refresh");
  });
}
async function rotate(id: string) {
  if (!confirm("Generate a new password? The previous password will stop working immediately.")) return;
  await run(async () => {
    setup.value = await apiJson<Credentials>(`/places/devices/${id}/rotate?detailed=${detailed.value}`, json("POST"));
    emit("refresh");
  });
}
async function revoke(id: string) {
  if (!confirm("Revoke this device? Its location reports will no longer be accepted.")) return;
  await run(async () => {
    await apiJson(`/places/devices/${id}`, json("DELETE"));
    if (setup.value?.device.id === id) setup.value = undefined;
    notice.value = "Device disconnected.";
    emit("refresh");
  });
}
async function sync(device: Device, enabled: boolean, queue: boolean, remove = false) {
  if (remove && !confirm("Remove outdated Places regions on this device? This requires OwnTracks 27.1.2 or newer. On older versions, remove outdated regions manually in OwnTracks.")) return;
  await run(async () => {
    const next = await apiJson<Device>(`/places/devices/${device.id}/sync`, json("PUT", { enabled, queue, remove }));
    devices.value = devices.value.map(item => item.id === next.id ? next : item);
    notice.value = queue ? "Geofences will sync on the next report." : enabled ? "Geofence sync enabled." : "Geofence sync disabled.";
    emit("refresh");
  });
}
function download() {
  if (!setup.value) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(setup.value.configuration, null, 2)], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url; link.download = "owntracks.otrc"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copy(value: string) {
  try { await navigator.clipboard.writeText(value); notice.value = "Copied."; }
  catch { notice.value = "Select the field to copy it manually."; }
}
async function save(field: "timezone" | "streetMap" | "retentionDays" | "reconstruction") {
  if (field === "retentionDays" && retentionDays.value !== "" && persisted.value.retentionDays !== retentionDays.value &&
      !confirm("Apply retention now and delete measurements older than this limit?")) return;
  await run(async () => {
    const saved = await apiJson<Settings>("/places/settings", json("PUT", {
      timezone: field === "timezone" ? timezone.value : persisted.value.timezone,
      retentionDays: field === "retentionDays" ? (retentionDays.value === "" ? null : Number(retentionDays.value)) : persisted.value.retentionDays,
      streetMap: field === "streetMap" ? streetMap.value : persisted.value.streetMap,
      reconstruction: field === "reconstruction" ? reconstruction.value : persisted.value.reconstruction,
    }));
    persisted.value = saved;
    if (field === "timezone") timezone.value = saved.timezone;
    if (field === "reconstruction") reconstruction.value = { ...defaultReconstruction, ...saved.reconstruction };
    notice.value = "Settings saved.";
    emit("refresh");
  });
}
async function erase() {
  if (!deletion.value) return;
  await run(async () => {
    await apiJson("/places/history", json("DELETE", deletion.value === "all" ? { all: true } : { all: false, from: from.value, to: to.value }));
    deletion.value = undefined; notice.value = "Location history deleted.";
    emit("refresh");
  });
}
</script>

<template>
  <div class="dashboard-panels places-columns places-settings-layout">
    <div class="dashboard-stack places-column">
    <section class="places-section places-panel dashboard-panel dashboard-inset">
      <h2>Devices</h2>
      <div class="places-disclosures">
        <div v-for="device in devices" :key="device.id" class="places-device" role="group" :aria-label="device.name">
          <div class="places-row device-heading">
            <AppIcon name="phone" :size="28" class="places-row-icon" />
            <span class="places-row-label">
              <strong>{{ device.name }}</strong>
              <small :class="{ 'device-reporting': device.status === 'Reporting' }">{{ device.revokedAt ? 'Disconnected' : device.status }}</small>
              <small>{{ lastReport(device) }}</small>
              <small v-if="device.linkedDeviceId">Linked to {{ devices.find(item => item.id === device.linkedDeviceId)?.name ?? 'device' }}</small>
            </span>
            <span v-if="device.battery && !device.revokedAt" class="places-row-value">{{ device.battery.battery }}%<small v-if="device.battery.charging === 2"> · Charging</small></span>
          </div>
          <div v-if="!device.revokedAt && device.sourceKind === 'owntracks'" class="device-geofences">
            <div class="places-entry">
              <a class="device-zone-link" href="/places#zones"><AppIcon name="pin" :size="19" /> <strong>Geofences</strong></a>
              <small>{{ regionCount() }} / 20 selected</small>
            </div>
            <progress :value="regionCount()" max="20" aria-label="Selected geofences" />
            <div class="places-entry device-sync-line">
              <small role="status">{{ geofenceStatus(device) }}</small>
              <button v-if="device.syncEnabled" type="button" :disabled="busy || !!device.syncRequested || (!regionCount() && !device.syncRemovals)" @click="sync(device, true, true, !!device.syncRemovals)">Sync geofences</button>
              <button v-else type="button" :disabled="busy" @click="sync(device, true, !!regionCount())">Enable sync</button>
            </div>
          </div>
          <PlacesDisclosure label="Advanced settings" icon="settings">
            <template v-if="!device.revokedAt">
              <label>Location source<select :value="device.sourceKind" :disabled="busy" @change="saveSource(device, ($event.target as HTMLSelectElement).value as Device['sourceKind'], null)"><option value="owntracks">OwnTracks</option><option value="shortcut">Shortcut</option></select></label>
              <label v-if="device.sourceKind === 'shortcut'">Same physical device<select :value="device.linkedDeviceId ?? ''" :disabled="busy" @change="saveSource(device, 'shortcut', ($event.target as HTMLSelectElement).value || null)"><option value="">Not linked</option><option v-if="device.linkedDeviceId && !linkTargets(device.id).some(item => item.id === device.linkedDeviceId)" :value="device.linkedDeviceId">Previously linked device</option><option v-for="target in linkTargets(device.id)" :key="target.id" :value="target.id">{{ target.name }}</option></select></label>
            </template>
            <template v-if="!device.revokedAt && device.sourceKind === 'owntracks'">
              <label class="places-check"><input type="checkbox" :checked="device.syncEnabled" :disabled="busy" @change="sync(device, ($event.target as HTMLInputElement).checked, ($event.target as HTMLInputElement).checked && !!regionCount())"> Geofence sync</label>
              <small v-if="device.syncSent">Last sent {{ stampLabel(device.syncSent, config.settings.timezone) }}</small>
              <small v-if="device.syncVerified">Last verified {{ stampLabel(device.syncVerified, config.settings.timezone) }}</small>
              <div v-if="device.syncEnabled" class="places-actions">
                <button type="button" :disabled="busy" @click="sync(device, true, true, true)">Remove outdated regions</button>
              </div>
              <a href="/api/places/zones/owntracks" download>Download geofences (.otrw)</a>
              <PlacesDisclosure label="OwnTracks help" icon="security">
                <p class="muted">Allow commands for this connection, keep remote configuration and location requests off, and choose Publish Waypoints to verify the result. The 20-region limit includes regions from other sources. On older iOS app versions remove outdated regions manually. Renaming a zone keeps its original device label.</p>
              </PlacesDisclosure>
            </template>
            <PlacesDisclosure label="Diagnostics" icon="analysis">
              <small v-if="device.lastReceived">Received {{ stampLabel(device.lastReceived, config.settings.timezone) }}</small>
              <small v-if="device.lastLocation">Last fix {{ stampLabel(device.lastLocation.stamp, config.settings.timezone) }} · {{ coordinate(device.lastLocation) }}</small>
              <small>Tracker ID: {{ device.tracker }}</small>
            </PlacesDisclosure>
            <div class="places-actions">
              <button type="button" :disabled="busy" @click="rotate(device.id)">{{ device.revokedAt ? 'Reconnect' : 'Rotate password' }}</button>
              <button v-if="!device.revokedAt" type="button" :disabled="busy" @click="revoke(device.id)">Disconnect device</button>
            </div>
          </PlacesDisclosure>
        </div>
        <PlacesDisclosure label="Connect another device" icon="add">
          <form class="places-form" @submit.prevent="connect">
            <div class="places-grid two">
              <label>Device name<input v-model.trim="name" required maxlength="60" placeholder="iPhone"></label>
              <label>Tracker ID<input v-model.trim="tracker" required minlength="2" maxlength="2" pattern="[A-Za-z0-9]{2}" placeholder="IP" autocapitalize="characters"></label>
            </div>
            <label>Location source<select v-model="sourceKind"><option value="owntracks">OwnTracks</option><option value="shortcut">Shortcut</option></select></label>
            <label v-if="sourceKind === 'shortcut'">Same physical device<select v-model="linkedDeviceId"><option value="">Not linked</option><option v-for="target in linkTargets()" :key="target.id" :value="target.id">{{ target.name }}</option></select></label>
            <label v-if="sourceKind === 'owntracks'" class="places-check"><input v-model="detailed" type="checkbox"> Use Move mode for the next configuration</label>
            <label v-if="sourceKind === 'owntracks' && regionCount()" class="places-check"><input v-model="bundleZones" type="checkbox"> Include selected geofences and enable sync for this device</label>
            <button type="submit" class="primary" :disabled="busy">Connect device</button>
          </form>
        </PlacesDisclosure>
      </div>
    </section>

    <section v-if="setup" class="places-section places-panel dashboard-panel dashboard-inset" aria-label="Location source setup">
      <div class="places-entry"><h2>Set up {{ setup.device.name }}</h2><button type="button" @click="setup = undefined">Done</button></div>
      <ol v-if="setup.device.sourceKind === 'owntracks'" class="places-steps">
        <li>Install <a href="https://apps.apple.com/at/app/owntracks/id692424691" target="_blank" rel="noreferrer">OwnTracks for iPhone</a>.</li>
        <li>In OwnTracks Settings, enable external configuration loading and confirm the warning. You can turn it off again after import.</li>
        <li>Download the configuration below. Open it from Files using Share → OwnTracks, review the changes, and import. Use the manual fields if Files does not offer OwnTracks.</li>
        <li>In iOS Settings → Privacy &amp; Security → Location Services → OwnTracks, enable Always and Precise Location.</li>
        <li>In OwnTracks, confirm {{ setup.configuration.monitoring === 1 ? 'Significant' : 'Move' }} monitoring and tap the publish location button to send your first report.</li>
        <li>Wait until this device shows Reporting. Delete the downloaded file from Files, including Recently Deleted.</li>
      </ol>
      <div class="places-actions">
        <button v-if="setup.device.sourceKind === 'owntracks'" type="button" class="primary" @click="download">Download owntracks.otrc</button>
        <button type="button" :disabled="busy" @click="run(async () => { devices = (await apiJson<{ devices: Device[] }>('/places/devices', { cache: 'no-store' })).devices; })">Check connection</button>
      </div>
      <p role="status">{{ devices.find(device => device.id === setup?.device.id)?.status ?? 'Waiting for location' }}</p>
      <small class="muted">The device password is shown only in this setup. Keep it private.</small>
      <details class="places-details" :open="setup.device.sourceKind === 'shortcut'">
        <summary>Connection details</summary>
        <p v-if="setup.device.sourceKind === 'owntracks'">Choose HTTP mode and enable authentication. Leave certificate validation enabled.</p>
        <p v-else>Send OwnTracks JSON over HTTPS using Basic authentication.</p>
        <div v-for="[label, value] in [['URL', setup.configuration.url], ['Username', setup.configuration.username], ['Password', setup.configuration.password], ['Device ID', setup.configuration.deviceId], ['Tracker ID', setup.configuration.tid]]" :key="label" class="places-copy">
          <label>{{ label }}<input :value="value" :type="label === 'Password' ? 'password' : 'text'" readonly autocomplete="off"></label>
          <button type="button" :aria-label="'Copy ' + label" @click="copy(value)">Copy</button>
        </div>
        <p v-if="setup.device.sourceKind === 'owntracks'" class="muted">If OwnTracks offers remote command controls, keep remote configuration and remote location requests off.</p>
      </details>
    </section>

    </div>
    <div class="dashboard-stack places-column">
    <section class="places-section places-panel dashboard-panel dashboard-inset">
      <h2>Preferences</h2>
      <div class="places-disclosures">
        <PlacesDisclosure label="Monitoring" icon="activity" :value="detailed ? 'Move' : 'Significant'">
          <label class="places-check"><input v-model="detailed" type="checkbox"> Use Move mode for the next configuration</label>
          <p class="muted">Significant mode is the default. Move mode records more detail and uses more battery. Existing devices can change modes in OwnTracks.</p>
        </PlacesDisclosure>
        <PlacesDisclosure label="Visit reconstruction" icon="history" :value="(persisted.reconstruction ?? defaultReconstruction).bridgeMinutes / 60 + ' h gap limit'">
          <form class="places-form" @submit.prevent="save('reconstruction')">
            <label>Maximum GPS gap (minutes)<input v-model.number="reconstruction.bridgeMinutes" type="number" min="30" max="1440" step="1" required></label>
            <small class="muted">Bridge matching location fixes up to this limit when there is no contradictory evidence. 30 restores the original conservative behavior.</small>
            <label>Current-place freshness (minutes)<input v-model.number="reconstruction.ongoingMinutes" type="number" min="0" max="1440" step="1" required></label>
            <small class="muted">How long to show a likely ongoing stay. Unconfirmed time is never added to totals. Set 0 to disable the hint.</small>
            <label>Maximum geofence stay (hours)<input v-model.number="reconstruction.geofenceHours" type="number" min="1" max="24" step="1" required></label>
            <small class="muted">Maximum duration of a matched enter/leave pair. These settings recalculate history without changing raw measurements.</small>
            <div class="places-actions"><button type="submit" :disabled="busy">Save reconstruction</button><button type="button" :disabled="busy" @click="reconstruction = { ...defaultReconstruction }">Reset defaults</button></div>
          </form>
        </PlacesDisclosure>
        <PlacesDisclosure label="Time zone" icon="history" :value="persisted.timezone">
          <form class="places-form" @submit.prevent="save('timezone')">
            <label>Time zone<input v-model.trim="timezone" required maxlength="80" placeholder="Europe/Vienna"></label>
            <button type="submit" :disabled="busy">Save time zone</button>
          </form>
        </PlacesDisclosure>
        <PlacesDisclosure label="Street map" icon="pin" :value="persisted.streetMap ? 'Enabled' : 'Disabled'">
          <form class="places-form" @submit.prevent="save('streetMap')">
            <label class="places-check"><input v-model="streetMap" type="checkbox"> Show OpenStreetMap streets</label>
            <small class="muted">New accounts default to the street map. Existing preferences are preserved. OpenStreetMap receives the map squares you view, which can reveal the area around a recorded location. dacho.me caches public map images on the server and draws your points and zones separately.</small>
            <button type="submit" :disabled="busy">Save settings</button>
          </form>
        </PlacesDisclosure>
      </div>
    </section>
    <section class="places-section places-panel dashboard-panel dashboard-inset">
      <h2>Data &amp; privacy</h2>
      <div class="places-disclosures">
        <PlacesDisclosure label="History retention" icon="history" :value="persisted.retentionDays ? persisted.retentionDays + ' days' : 'Keep all'">
          <form class="places-form" @submit.prevent="save('retentionDays')">
            <label>Keep history (days)<input v-model="retentionDays" type="number" min="7" max="3650" placeholder="Keep all"></label>
            <button type="submit" :disabled="busy">Save retention</button>
          </form>
        </PlacesDisclosure>
        <PlacesDisclosure label="Export data" icon="data">
          <div class="places-actions"><a href="/api/places/export?format=json" download>Export JSON</a><a href="/api/places/export?format=csv" download>Export CSV</a></div>
        </PlacesDisclosure>
        <PlacesDisclosure label="Privacy information" icon="security">
          <p class="muted">Deleted records are removed from live history. Copies may remain in backups until those backups expire. Revoking a device does not change location monitoring on the phone.</p>
          <p class="muted">Address searches send only entered text and a broad Austria preference to the search provider.</p>
        </PlacesDisclosure>
        <PlacesDisclosure label="Delete history" icon="trash">
          <form v-if="!deletion" class="places-form" @submit.prevent="deletion = 'range'">
            <div class="places-grid two">
              <label>Delete from<input v-model="from" type="date" required></label>
              <label>Through<input v-model="to" type="date" :min="from" required></label>
            </div>
            <div class="places-actions">
              <button type="submit" :disabled="busy">Delete date range</button>
              <button type="button" :disabled="busy" @click="deletion = 'all'">Delete all history</button>
            </div>
          </form>
          <div v-else class="places-form">
            <p>Delete {{ deletion === 'all' ? 'all measurements and transitions' : 'measurements and transitions from ' + from + ' through ' + to }}? Devices and zones stay configured.</p>
            <div class="places-actions">
              <button type="button" :disabled="busy" @click="erase">Confirm deletion</button>
              <button type="button" :disabled="busy" @click="deletion = undefined">Cancel</button>
            </div>
          </div>
        </PlacesDisclosure>
      </div>
    </section>
    <slot />
    </div>
    <InlineNotice v-if="error" class="places-full-width" tone="error" role="alert">{{ error }}</InlineNotice>
    <p v-if="notice" class="places-full-width" role="status">{{ notice }}</p>
  </div>
</template>

<style scoped>
.places-device { display: grid; gap: 8px; padding: 8px 4px; border-bottom: 1px solid var(--line); min-width: 0; }
.device-heading { padding-block: 4px; }
.device-reporting { color: #438d69; }
.device-geofences { display: grid; gap: 6px; padding: 8px 4px; border-top: 1px solid var(--line); }
.device-geofences .places-entry { justify-content: space-between; flex-wrap: wrap; }
.device-zone-link { display: inline-flex; align-items: center; gap: 7px; color: var(--text); text-decoration: none; }
.device-geofences progress { width: 100%; height: 5px; accent-color: #769bc9; }
.device-sync-line button { min-height: 44px; }
.places-device > .places-disclosure { border-top: 1px solid var(--line); }
</style>
