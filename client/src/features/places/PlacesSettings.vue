<script setup lang="ts">
import { onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import PlacesDisclosure from "./PlacesDisclosure.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import type { Config, Device, Settings } from "./model";
import { coordinate, stampLabel } from "./model";

const props = defineProps<{ config: Config }>();
const emit = defineEmits<{ refresh: [] }>();
type Credentials = { device: Device; configuration: { username: string; password: string; url: string; deviceId: string; tid: string; monitoring: number } };
const setup = ref<Credentials>();
const name = ref("");
const tracker = ref("");
const detailed = ref(false), bundleZones = ref(false);
const busy = ref(false), error = ref(""), notice = ref("");
const persisted = ref(props.config.settings);
watch(() => props.config.settings, value => { persisted.value = value; });
const timezone = ref(props.config.settings.timezone);
const streetMap = ref(props.config.settings.streetMap);
const retentionDays = ref<number | "">(props.config.settings.retentionDays ?? "");
const from = ref(props.config.today), to = ref(props.config.today);
const deletion = ref<"range" | "all">();
const devices = ref(props.config.devices);
const regionCount = () => props.config.zones.filter(zone => zone.sync && zone.enabled).length;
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
      name: name.value, tracker: tracker.value, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, sync: bundleZones.value,
    }));
    name.value = ""; tracker.value = "";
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
  if (!confirm("Revoke this device? OwnTracks will stop sending successfully. Change its settings on the phone to stop monitoring.")) return;
  await run(async () => {
    await apiJson(`/places/devices/${id}`, json("DELETE"));
    if (setup.value?.device.id === id) setup.value = undefined;
    notice.value = "Device revoked.";
    emit("refresh");
  });
}
async function sync(device: Device, enabled: boolean, queue: boolean, remove = false) {
  if (remove && !confirm("Send targeted removals for previously sent Places regions that are no longer selected? Use OwnTracks 27.1.2 or newer and verify the result in Regions.")) return;
  await run(async () => {
    const next = await apiJson<Device>(`/places/devices/${device.id}/sync`, json("PUT", { enabled, queue, remove }));
    devices.value = devices.value.map(item => item.id === next.id ? next : item);
    notice.value = queue ? "Sync queued for the next report." : enabled ? "Geofence sync enabled." : "Geofence sync disabled.";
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
async function save(field: "timezone" | "streetMap" | "retentionDays") {
  if (field === "retentionDays" && retentionDays.value !== "" && persisted.value.retentionDays !== retentionDays.value &&
      !confirm("Apply retention now and delete measurements older than this limit?")) return;
  await run(async () => {
    const saved = await apiJson<Settings>("/places/settings", json("PUT", {
      timezone: field === "timezone" ? timezone.value : persisted.value.timezone,
      retentionDays: field === "retentionDays" ? (retentionDays.value === "" ? null : Number(retentionDays.value)) : persisted.value.retentionDays,
      streetMap: field === "streetMap" ? streetMap.value : persisted.value.streetMap,
    }));
    persisted.value = saved;
    if (field === "timezone") timezone.value = saved.timezone;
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
  <div class="places-stack">
    <section class="places-section">
      <h2>Devices</h2>
      <div class="places-disclosures">
        <PlacesDisclosure v-for="device in devices" :key="device.id" :label="device.name" icon="phone"
          :description="device.status + (device.battery ? ' · ' + device.battery.battery + '% battery' + (device.battery.charging === 2 ? ' · Charging' : '') : '')">
          <small v-if="device.lastReceived">Received {{ stampLabel(device.lastReceived, config.settings.timezone) }}</small>
          <small v-if="device.lastLocation">Last fix {{ stampLabel(device.lastLocation.stamp, config.settings.timezone) }} · {{ coordinate(device.lastLocation) }}</small>
          <div class="places-actions">
            <button type="button" :disabled="busy" @click="rotate(device.id)">{{ device.revokedAt ? 'Reconnect' : 'Rotate password' }}</button>
            <button v-if="!device.revokedAt" type="button" :disabled="busy" @click="revoke(device.id)">Revoke</button>
          </div>
          <details v-if="!device.revokedAt" class="places-details">
            <summary>Device geofences</summary>
            <p class="muted">{{ regionCount() }} of 20 selected. The limit includes any other regions already monitored by OwnTracks.</p>
            <label class="places-check"><input type="checkbox" :checked="device.syncEnabled" :disabled="busy" @change="sync(device, ($event.target as HTMLInputElement).checked, false)"> Allow sending selected geofences to this device</label>
            <div v-if="device.syncEnabled" class="places-actions">
              <button type="button" :disabled="busy || !regionCount()" @click="sync(device, true, true)">{{ device.syncRequested ? 'Queue again' : 'Queue sync' }}</button>
              <button type="button" :disabled="busy" @click="sync(device, true, true, true)">Sync with removals</button>
              <small v-if="device.syncRequested">Waiting for the next report</small>
              <small v-else-if="device.syncVerified">Verified from waypoint report {{ stampLabel(device.syncVerified, config.settings.timezone) }}</small>
              <small v-else-if="device.syncSent">Last sent {{ stampLabel(device.syncSent, config.settings.timezone) }}. Verify Regions in OwnTracks.</small>
            </div>
            <p class="muted">In OwnTracks allow commands for this connection, keep remote configuration and location requests off, and choose Publish Waypoints to check the result. For older iOS app versions, remove outdated regions manually. A renamed zone keeps its original device label.</p>
            <a href="/api/places/zones/owntracks" download>Download selected geofences (.otrw)</a>
          </details>
        </PlacesDisclosure>
        <PlacesDisclosure label="Connect another device" icon="add">
          <form class="places-form" @submit.prevent="connect">
            <div class="places-grid two">
              <label>Device name<input v-model.trim="name" required maxlength="60" placeholder="iPhone"></label>
              <label>Tracker ID<input v-model.trim="tracker" required minlength="2" maxlength="2" pattern="[A-Za-z0-9]{2}" placeholder="IP" autocapitalize="characters"></label>
            </div>
            <label class="places-check"><input v-model="detailed" type="checkbox"> Use Move mode for the next configuration</label>
            <small class="muted">Move mode records more detail and uses more battery. Significant mode is the default.</small>
            <label v-if="regionCount()" class="places-check"><input v-model="bundleZones" type="checkbox"> Include selected geofences and enable sync for this device</label>
            <button type="submit" class="primary" :disabled="busy">Connect device</button>
          </form>
        </PlacesDisclosure>
      </div>
    </section>

    <section v-if="setup" class="places-section" aria-label="OwnTracks setup">
      <div class="places-entry"><h2>Set up {{ setup.device.name }}</h2><button type="button" @click="setup = undefined">Done</button></div>
      <ol class="places-steps">
        <li>Install <a href="https://apps.apple.com/at/app/owntracks/id692424691" target="_blank" rel="noreferrer">OwnTracks for iPhone</a>.</li>
        <li>In OwnTracks Settings, enable external configuration loading and confirm the warning. You can turn it off again after import.</li>
        <li>Download the configuration below. Open it from Files using Share → OwnTracks, review the changes, and import. Use the manual fields if Files does not offer OwnTracks.</li>
        <li>In iOS Settings → Privacy &amp; Security → Location Services → OwnTracks, enable Always and Precise Location.</li>
        <li>In OwnTracks, confirm {{ setup.configuration.monitoring === 1 ? 'Significant' : 'Move' }} monitoring and tap the publish location button to send your first report.</li>
        <li>Wait until this device shows Reporting. Delete the downloaded file from Files, including Recently Deleted.</li>
      </ol>
      <div class="places-actions">
        <button type="button" class="primary" @click="download">Download owntracks.otrc</button>
        <button type="button" :disabled="busy" @click="run(async () => { devices = (await apiJson<{ devices: Device[] }>('/places/devices', { cache: 'no-store' })).devices; })">Check connection</button>
      </div>
      <p role="status">{{ devices.find(device => device.id === setup?.device.id)?.status ?? 'Waiting for location' }}</p>
      <small class="muted">This file contains a device password shown only in this setup. Keep it private.</small>
      <details class="places-details">
        <summary>Manual connection fields</summary>
        <p>Choose HTTP mode and enable authentication. Leave certificate validation enabled.</p>
        <div v-for="[label, value] in [['URL', setup.configuration.url], ['Username', setup.configuration.username], ['Password', setup.configuration.password], ['Device ID', setup.configuration.deviceId], ['Tracker ID', setup.configuration.tid]]" :key="label" class="places-copy">
          <label>{{ label }}<input :value="value" :type="label === 'Password' ? 'password' : 'text'" readonly autocomplete="off"></label>
          <button type="button" :aria-label="'Copy ' + label" @click="copy(value)">Copy</button>
        </div>
        <p class="muted">If OwnTracks offers remote command controls, keep remote configuration and remote location requests off.</p>
      </details>
    </section>

    <section class="places-section">
      <h2>Preferences</h2>
      <div class="places-disclosures">
        <PlacesDisclosure label="Monitoring" icon="activity" :value="detailed ? 'Move' : 'Significant'">
          <label class="places-check"><input v-model="detailed" type="checkbox"> Use Move mode for the next configuration</label>
          <p class="muted">Significant mode is the default. Move mode records more detail and uses more battery. Existing devices can change modes in OwnTracks.</p>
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
            <small class="muted">OpenStreetMap receives the map squares you view, which can reveal the area around a recorded location. dacho.me sends the tile requests and draws your points and zones separately.</small>
            <button type="submit" :disabled="busy">Save settings</button>
          </form>
        </PlacesDisclosure>
        <PlacesDisclosure label="Geofences" icon="pin" :value="regionCount() + ' / 20'">
          <p class="muted">Select regions in Zones and manage syncing under each device.</p>
          <a href="/places#zones">Manage zones</a>
        </PlacesDisclosure>
      </div>
    </section>
    <section class="places-section">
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
    <InlineNotice v-if="error" tone="error" role="alert">{{ error }}</InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
  </div>
</template>
