<script setup lang="ts">
import DateRangePicker from "../../shared/DateRangePicker.vue";
import {
  computed,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import { apiJson } from "../../shared/api";
import PlacesDisclosure from "./PlacesDisclosure.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import type { Config, Device, Settings } from "./model";
import { coordinate, stampLabel, defaultReconstruction } from "./model";

const props = defineProps<{ config: Config }>();
const emit = defineEmits<{ refresh: [] }>();
type Credentials = {
  device: Device;
  configuration: {
    username: string;
    password: string;
    url: string;
    deviceId: string;
    tid: string;
    monitoring: number;
  };
};
const setup = ref<Credentials>();
const sheet = ref<"source" | "geofences" | "add" | "credentials">();
const selectedId = ref<string>();
const rotating = ref(false);
const addParent = ref<Device>();
const name = ref("");
const tracker = ref("");
const sourceKind = ref<Device["sourceKind"]>("owntracks");
const linkedDeviceId = ref("");
const detailed = ref(false),
  bundleZones = ref(false);
const busy = ref(false),
  error = ref(""),
  notice = ref("");
const persisted = ref(props.config.settings);
watch(
  () => props.config.settings,
  (value) => {
    persisted.value = value;
  },
);
const timezone = ref(props.config.settings.timezone);
const streetMap = ref(props.config.settings.streetMap);
const retentionDays = ref<number | "">(
  props.config.settings.retentionDays ?? "",
);
const reconstruction = ref({
  ...defaultReconstruction,
  ...props.config.settings.reconstruction,
});
const from = ref(props.config.today),
  to = ref(props.config.today);
const deletion = ref<"range" | "all">();
const devices = ref(props.config.devices);
const selected = computed(() =>
  devices.value.find((device) => device.id === selectedId.value),
);
const groups = computed(() => {
  const known = new Set(devices.value.map((device) => device.id));
  const result = new Map<string, { root: Device; sources: Device[] }>();
  for (const device of devices.value) {
    const parent =
      device.sourceKind === "shortcut" &&
      device.linkedDeviceId &&
      known.has(device.linkedDeviceId)
        ? devices.value.find((item) => item.id === device.linkedDeviceId)!
        : device;
    if (!result.has(parent.id))
      result.set(parent.id, { root: parent, sources: [] });
    result.get(parent.id)!.sources.push(device);
  }
  return [...result.values()].map((group) => ({
    ...group,
    sources: [...group.sources].sort(
      (a, b) => Number(a.id !== group.root.id) - Number(b.id !== group.root.id),
    ),
    latest: [...group.sources]
      .filter((item) => !item.revokedAt && item.lastLocation)
      .sort((a, b) => b.lastLocation!.stamp - a.lastLocation!.stamp)[0],
    battery: [...group.sources]
      .filter((item) => !item.revokedAt && item.battery)
      .sort(
        (a, b) =>
          (b.lastLocation?.stamp ?? b.lastReceived ?? 0) -
          (a.lastLocation?.stamp ?? a.lastReceived ?? 0),
      )[0]?.battery,
    owntracks: group.sources.find(
      (item) => item.sourceKind === "owntracks" && !item.revokedAt,
    ),
  }));
});
const sourceLabel = (device: Device) =>
  device.sourceKind === "shortcut" ? "Shortcut" : "OwnTracks";
const sheetTitle = computed(() => {
  if (sheet.value === "credentials" && setup.value)
    return (
      (rotating.value ? "New password · " : "Set up ") + setup.value.device.name
    );
  if (sheet.value === "add")
    return addParent.value
      ? "Add source · " + addParent.value.name
      : "Connect another device";
  if (sheet.value === "geofences")
    return "Geofences · " + (selected.value?.name ?? "");
  return selected.value
    ? sourceLabel(selected.value) + " · " + selected.value.name
    : "Location source";
});
function openSource(device: Device, mode: "source" | "geofences" = "source") {
  selectedId.value = device.id;
  sheet.value = mode;
  error.value = "";
  notice.value = "";
}
function openAdd(parent?: Device) {
  addParent.value = parent;
  name.value = parent ? parent.name + " Shortcut" : "";
  tracker.value = "";
  sourceKind.value = parent ? "shortcut" : "owntracks";
  linkedDeviceId.value = parent?.id ?? "";
  bundleZones.value = false;
  error.value = "";
  notice.value = "";
  sheet.value = "add";
}
function closeSheet() {
  sheet.value = undefined;
  setup.value = undefined;
  selectedId.value = undefined;
  addParent.value = undefined;
  rotating.value = false;
  error.value = "";
  notice.value = "";
}
function relativeTime(stamp?: number | null) {
  if (!stamp) return "No reports";
  const minutes = Math.max(0, Math.floor((Date.now() - stamp) / 60_000));
  return minutes < 1
    ? "Just now"
    : minutes < 60
      ? minutes + " min ago"
      : stampLabel(stamp, props.config.settings.timezone);
}
const linkTargets = (id?: string) =>
  devices.value.filter(
    (device) =>
      device.id !== id &&
      device.sourceKind === "owntracks" &&
      !device.revokedAt,
  );
const regionCount = () =>
  props.config.zones.filter((zone) => zone.sync && zone.enabled).length;
function lastReport(device: Device) {
  if (!device.lastReceived) return "No reports yet";
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - device.lastReceived) / 60_000),
  );
  return minutes < 1
    ? "Last report just now"
    : minutes < 60
      ? "Last report " + minutes + " min ago"
      : "Last report " +
        stampLabel(device.lastReceived, props.config.settings.timezone);
}
function geofenceStatus(device: Device) {
  if (!device.syncEnabled) return "Off";
  if (device.syncRequested) return "Pending · next report";
  if (device.syncRemovals) return "Outdated regions to remove";
  if (device.syncVerified)
    return (
      "Verified · " +
      stampLabel(device.syncVerified, props.config.settings.timezone)
    );
  if (device.syncSent) return "Sent · awaiting verification";
  return "Not yet verified";
}
watch(
  () => props.config.devices,
  (value) => {
    devices.value = value;
  },
);
let timer: ReturnType<typeof setInterval> | undefined;
async function refreshDevices() {
  if (document.visibilityState === "hidden" || busy.value) return;
  try {
    devices.value = (
      await apiJson<{ devices: Device[] }>("/places/devices", {
        cache: "no-store",
      })
    ).devices;
  } catch {
    /* The manual status action reports failures. */
  }
}
onMounted(() => {
  timer = setInterval(() => {
    void refreshDevices();
  }, 12000);
});
onDeactivated(closeSheet);
onUnmounted(() => {
  clearInterval(timer);
  setup.value = undefined;
});

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await action();
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "The request could not be completed.";
  } finally {
    busy.value = false;
  }
}
const json = (method: string, value?: unknown) => ({
  method,
  ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  cache: "no-store" as const,
});
async function connect() {
  await run(async () => {
    setup.value = await apiJson<Credentials>(
      "/places/devices?detailed=" + detailed.value,
      json("POST", {
        name: name.value,
        tracker: tracker.value,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        sourceKind: sourceKind.value,
        linkedDeviceId:
          sourceKind.value === "shortcut" ? linkedDeviceId.value || null : null,
        sync: sourceKind.value === "owntracks" && bundleZones.value,
      }),
    );
    rotating.value = false;
    sheet.value = "credentials";
    name.value = "";
    tracker.value = "";
    sourceKind.value = "owntracks";
    linkedDeviceId.value = "";
    emit("refresh");
  });
}
async function saveSource(
  device: Device,
  kind: Device["sourceKind"],
  linked: string | null,
) {
  await run(async () => {
    const next = await apiJson<Device>(
      `/places/devices/${device.id}/source`,
      json("PUT", {
        sourceKind: kind,
        linkedDeviceId: kind === "shortcut" ? linked : null,
      }),
    );
    devices.value = devices.value.map((item) =>
      item.id === next.id ? next : item,
    );
    notice.value = "Location source saved.";
    emit("refresh");
  });
}
async function rotate(id: string) {
  if (
    !confirm(
      "Generate a new password? The previous password will stop working immediately.",
    )
  )
    return;
  await run(async () => {
    setup.value = await apiJson<Credentials>(
      `/places/devices/${id}/rotate?detailed=${detailed.value}`,
      json("POST"),
    );
    rotating.value = true;
    sheet.value = "credentials";
    emit("refresh");
  });
}
async function revoke(id: string) {
  if (
    !confirm(
      "Revoke this device? Its location reports will no longer be accepted.",
    )
  )
    return;
  await run(async () => {
    await apiJson(`/places/devices/${id}`, json("DELETE"));
    if (setup.value?.device.id === id) setup.value = undefined;
    notice.value = "Source disconnected.";
    emit("refresh");
  });
}
async function sync(
  device: Device,
  enabled: boolean,
  queue: boolean,
  remove = false,
) {
  if (
    remove &&
    !confirm(
      "Remove outdated Places regions on this device? This requires OwnTracks 27.1.2 or newer. On older versions, remove outdated regions manually in OwnTracks.",
    )
  )
    return;
  await run(async () => {
    const next = await apiJson<Device>(
      `/places/devices/${device.id}/sync`,
      json("PUT", { enabled, queue, remove }),
    );
    devices.value = devices.value.map((item) =>
      item.id === next.id ? next : item,
    );
    notice.value = queue
      ? "Geofences will sync on the next report."
      : enabled
        ? "Geofence sync enabled."
        : "Geofence sync disabled.";
    emit("refresh");
  });
}
function download() {
  if (!setup.value) return;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(setup.value.configuration, null, 2)], {
      type: "application/octet-stream",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "owntracks.otrc";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    notice.value = "Copied.";
  } catch {
    notice.value = "Select the field to copy it manually.";
  }
}
async function save(
  field: "timezone" | "streetMap" | "retentionDays" | "reconstruction",
) {
  if (
    field === "retentionDays" &&
    retentionDays.value !== "" &&
    persisted.value.retentionDays !== retentionDays.value &&
    !confirm(
      "Apply retention now and delete measurements older than this limit?",
    )
  )
    return;
  await run(async () => {
    const saved = await apiJson<Settings>(
      "/places/settings",
      json("PUT", {
        timezone:
          field === "timezone" ? timezone.value : persisted.value.timezone,
        retentionDays:
          field === "retentionDays"
            ? retentionDays.value === ""
              ? null
              : Number(retentionDays.value)
            : persisted.value.retentionDays,
        streetMap:
          field === "streetMap" ? streetMap.value : persisted.value.streetMap,
        reconstruction:
          field === "reconstruction"
            ? reconstruction.value
            : persisted.value.reconstruction,
      }),
    );
    persisted.value = saved;
    if (field === "timezone") timezone.value = saved.timezone;
    if (field === "reconstruction")
      reconstruction.value = {
        ...defaultReconstruction,
        ...saved.reconstruction,
      };
    notice.value = "Settings saved.";
    emit("refresh");
  });
}
async function erase() {
  if (!deletion.value) return;
  await run(async () => {
    await apiJson(
      "/places/history",
      json(
        "DELETE",
        deletion.value === "all"
          ? { all: true }
          : { all: false, from: from.value, to: to.value },
      ),
    );
    deletion.value = undefined;
    notice.value = "Location history deleted.";
    emit("refresh");
  });
}
</script>

<template>
  <div class="dashboard-panels places-columns places-settings-layout">
    <div class="dashboard-stack places-column">
      <section
        class="places-section places-panel dashboard-panel dashboard-inset"
      >
        <h2>Devices</h2>
        <div class="physical-devices">
          <article
            v-for="group in groups"
            :key="group.root.id"
            class="physical-device"
            role="group"
            :aria-label="group.root.name"
          >
            <header class="physical-device-heading">
              <AppIcon name="phone" :size="28" class="places-row-icon" />
              <span class="places-row-label">
                <strong>{{ group.root.name }}</strong>
                <small>{{
                  group.latest
                    ? "Last seen " +
                      relativeTime(group.latest.lastLocation?.stamp)
                    : group.sources.every((item) => item.revokedAt)
                      ? "Disconnected"
                      : "Waiting for location"
                }}</small>
              </span>
              <span v-if="group.battery" class="physical-battery"
                >{{ group.battery.battery }}%<small
                  v-if="group.battery.charging === 2"
                  >Charging</small
                ></span
              >
            </header>
            <div class="physical-device-sources">
              <small class="device-section-label">Location sources</small>
              <button
                v-for="device in group.sources"
                :key="device.id"
                type="button"
                class="places-row source-row"
                :aria-label="sourceLabel(device) + ' · ' + device.name"
                @click="openSource(device)"
              >
                <span
                  class="source-dot"
                  :class="{
                    'source-reporting':
                      device.status === 'Reporting' && !device.revokedAt,
                  }"
                  :aria-label="
                    device.revokedAt ? 'Disconnected' : device.status
                  "
                  role="img"
                ></span>
                <span class="places-row-label"
                  ><strong>{{ sourceLabel(device) }}</strong
                  ><small
                    v-if="
                      group.sources.filter(
                        (item) => item.sourceKind === device.sourceKind,
                      ).length > 1
                    "
                    >{{ device.name }}</small
                  ></span
                >
                <span class="places-row-value">{{
                  device.revokedAt
                    ? "Disconnected"
                    : relativeTime(device.lastReceived)
                }}</span>
                <AppIcon name="right" class="places-chevron" :size="16" />
              </button>
            </div>
            <div v-if="group.owntracks" class="physical-device-actions">
              <button
                type="button"
                class="places-row"
                @click="openSource(group.owntracks, 'geofences')"
              >
                <AppIcon name="pin" :size="19" class="places-row-icon" /><span
                  class="places-row-label"
                  ><strong>Geofences</strong></span
                >
                <span class="places-row-value">{{
                  group.owntracks.syncEnabled ? regionCount() + " / 20" : "Off"
                }}</span><AppIcon
                  name="right"
                  class="places-chevron"
                  :size="16"
                />
              </button>
              <button
                type="button"
                class="places-row"
                @click="openAdd(group.owntracks)"
              >
                <AppIcon name="add" :size="19" class="places-row-icon" /><span
                  class="places-row-label"
                  >Add location source</span
                >
              </button>
            </div>
          </article>
        </div>
        <button
          type="button"
          class="places-row connect-device"
          @click="openAdd()"
        >
          <AppIcon name="add" :size="19" class="places-row-icon" /><span
            class="places-row-label"
            ><strong>Connect another device</strong></span
          ><AppIcon name="right" :size="16" class="places-chevron" />
        </button>
      </section>

      <AppSheet :open="!!sheet" :title="sheetTitle" @close="closeSheet">
        <template v-if="sheet === 'source' && selected">
          <div class="places-entry">
            <strong>{{ selected.name }}</strong
            ><small>{{
              selected.revokedAt ? "Disconnected" : lastReport(selected)
            }}</small>
          </div>
          <div v-if="!selected.revokedAt" class="places-form source-fields">
            <label
              >Location source<select
                :value="selected.sourceKind"
                :disabled="busy"
                @change="
                  saveSource(
                    selected,
                    ($event.target as HTMLSelectElement)
                      .value as Device['sourceKind'],
                    null,
                  )
                "
              >
                <option value="owntracks">OwnTracks</option>
                <option value="shortcut">Shortcut</option>
              </select></label
            >
            <label v-if="selected.sourceKind === 'shortcut'"
              >Same physical device<select
                :value="selected.linkedDeviceId ?? ''"
                :disabled="busy"
                @change="
                  saveSource(
                    selected,
                    'shortcut',
                    ($event.target as HTMLSelectElement).value || null,
                  )
                "
              >
                <option value="">Not linked</option>
                <option
                  v-if="
                    selected.linkedDeviceId &&
                    !linkTargets(selected.id).some(
                      (item) => item.id === selected?.linkedDeviceId,
                    )
                  "
                  :value="selected.linkedDeviceId"
                >
                  Previously linked device
                </option>
                <option
                  v-for="target in linkTargets(selected.id)"
                  :key="target.id"
                  :value="target.id"
                >
                  {{ target.name }}
                </option>
              </select></label
            >
          </div>
          <PlacesDisclosure label="Diagnostics" icon="analysis">
            <small v-if="selected.lastReceived"
              >Received
              {{
                stampLabel(selected.lastReceived, config.settings.timezone)
              }}</small
            >
            <small v-if="selected.lastLocation"
              >Last fix
              {{
                stampLabel(
                  selected.lastLocation.stamp,
                  config.settings.timezone,
                )
              }}
              · {{ coordinate(selected.lastLocation) }}</small
            >
            <small>Tracker ID: {{ selected.tracker }}</small>
          </PlacesDisclosure>
          <div class="places-actions source-actions">
            <button type="button" :disabled="busy" @click="rotate(selected.id)">
              {{ selected.revokedAt ? "Reconnect" : "Rotate password" }}
            </button>
            <button
              v-if="!selected.revokedAt"
              type="button"
              class="danger"
              :disabled="busy"
              @click="revoke(selected.id)"
            >
              Disconnect source
            </button>
          </div>
        </template>
        <template v-else-if="sheet === 'geofences' && selected">
          <div class="places-entry">
            <strong>{{ regionCount() }} / 20 selected</strong
            ><a href="/places#zones" @click="closeSheet">Manage zones</a>
          </div>
          <progress
            class="geofence-progress"
            :value="regionCount()"
            max="20"
            aria-label="Selected geofences"
          />
          <small role="status">{{ geofenceStatus(selected) }}</small>
          <label class="places-check"
            ><input
              type="checkbox"
              :checked="selected.syncEnabled"
              :disabled="busy"
              @change="
                sync(
                  selected,
                  ($event.target as HTMLInputElement).checked,
                  ($event.target as HTMLInputElement).checked &&
                    !!regionCount(),
                )
              "
            />
            Geofence sync</label
          >
          <button
            v-if="selected.syncEnabled"
            type="button"
            :disabled="
              busy ||
              !!selected.syncRequested ||
              (!regionCount() && !selected.syncRemovals)
            "
            @click="sync(selected, true, true, !!selected.syncRemovals)"
          >
            Sync geofences
          </button>
          <PlacesDisclosure label="Advanced" icon="settings">
            <small v-if="selected.syncSent"
              >Last sent
              {{
                stampLabel(selected.syncSent, config.settings.timezone)
              }}</small
            >
            <small v-if="selected.syncVerified"
              >Last verified
              {{
                stampLabel(selected.syncVerified, config.settings.timezone)
              }}</small
            >
            <button
              v-if="selected.syncEnabled"
              type="button"
              :disabled="busy"
              @click="sync(selected, true, true, true)"
            >
              Remove outdated regions
            </button>
            <a href="/api/places/zones/owntracks" download
              >Download geofences (.otrw)</a
            >
            <small
              >Allow OwnTracks commands and publish waypoints to verify sync.
              Keep remote configuration and location requests off.</small
            >
          </PlacesDisclosure>
        </template>
        <form
          v-else-if="sheet === 'add'"
          class="places-form"
          @submit.prevent="connect"
        >
          <label
            >Device name<input
              v-model.trim="name"
              required
              maxlength="60"
              placeholder="iPhone"
          /></label>
          <label
            >Tracker ID<input
              v-model.trim="tracker"
              required
              minlength="2"
              maxlength="2"
              pattern="[A-Za-z0-9]{2}"
              placeholder="IP"
              autocapitalize="characters"
          /></label>
          <label v-if="!addParent"
            >Location source<select v-model="sourceKind">
              <option value="owntracks">OwnTracks</option>
              <option value="shortcut">Shortcut</option>
            </select></label
          >
          <label v-if="sourceKind === 'shortcut' && !addParent"
            >Same physical device<select v-model="linkedDeviceId">
              <option value="">Not linked</option>
              <option
                v-for="target in linkTargets()"
                :key="target.id"
                :value="target.id"
              >
                {{ target.name }}
              </option>
            </select></label
          >
          <label v-if="sourceKind === 'owntracks'" class="places-check"
            ><input v-model="detailed" type="checkbox" /> Use Move mode</label
          >
          <label
            v-if="sourceKind === 'owntracks' && regionCount()"
            class="places-check"
            ><input v-model="bundleZones" type="checkbox" /> Enable geofence
            sync</label
          >
          <button type="submit" class="dashboard-primary" :disabled="busy">
            {{ addParent ? "Add source" : "Connect device" }}
          </button>
        </form>
        <template v-else-if="sheet === 'credentials' && setup">
          <p v-if="rotating" class="muted">
            The previous password no longer works. Update this location source
            with the new password.
          </p>
          <p v-else class="muted">
            {{
              setup.device.sourceKind === "owntracks"
                ? "Import the configuration into OwnTracks or enter the connection details manually."
                : "Send location JSON over HTTPS using Basic authentication."
            }}
          </p>
          <button
            v-if="setup.device.sourceKind === 'owntracks'"
            type="button"
            class="dashboard-primary"
            @click="download"
          >
            Download owntracks.otrc
          </button>
          <div
            v-for="[label, value] in [
              ['URL', setup.configuration.url],
              ['Username', setup.configuration.username],
              ['Password', setup.configuration.password],
              ['Tracker ID', setup.configuration.tid],
            ]"
            :key="label"
            class="places-copy"
          >
            <label
              >{{ label
              }}<input
                :value="value"
                :type="label === 'Password' ? 'password' : 'text'"
                readonly
                autocomplete="off"
            /></label>
            <button
              type="button"
              :aria-label="'Copy ' + label"
              @click="copy(value)"
            >
              Copy
            </button>
          </div>
          <small class="muted"
            >The password is shown only here. Keep it private.</small
          >
          <PlacesDisclosure
            v-if="setup.device.sourceKind === 'owntracks'"
            label="OwnTracks setup help"
            icon="security"
          >
            <p>
              Enable external configuration loading in OwnTracks, open the
              downloaded file from Files, import, then disable external
              configuration loading again. Enable Always and Precise Location in
              iOS settings. Delete the file after setup.
            </p>
          </PlacesDisclosure>
          <button
            type="button"
            :disabled="busy"
            @click="
              run(async () => {
                devices = (
                  await apiJson<{ devices: Device[] }>('/places/devices', {
                    cache: 'no-store',
                  })
                ).devices;
              })
            "
          >
            Check connection
          </button>
          <small role="status">{{
            devices.find((device) => device.id === setup?.device.id)?.status ??
            "Waiting for location"
          }}</small>
        </template>
        <InlineNotice v-if="sheet && error" tone="error" role="alert">{{
          error
        }}</InlineNotice>
        <p v-if="sheet && notice" role="status">{{ notice }}</p>
      </AppSheet>
    </div>
    <div class="dashboard-stack places-column">
      <section
        class="places-section places-panel dashboard-panel dashboard-inset"
      >
        <h2>Preferences</h2>
        <div class="places-disclosures">
          <PlacesDisclosure
            label="Monitoring"
            icon="activity"
            :value="detailed ? 'Move' : 'Significant'"
          >
            <label class="places-check"
              ><input v-model="detailed" type="checkbox" /> Use Move mode for
              the next configuration</label
            >
            <p class="muted">
              Significant mode is the default. Move mode records more detail and
              uses more battery. Existing devices can change modes in OwnTracks.
            </p>
          </PlacesDisclosure>
          <PlacesDisclosure
            label="Visit reconstruction"
            icon="history"
            :value="
              (persisted.reconstruction ?? defaultReconstruction)
                .bridgeMinutes /
                60 +
              ' h gap limit'
            "
          >
            <form class="places-form" @submit.prevent="save('reconstruction')">
              <label
                >Maximum GPS gap (minutes)<input
                  v-model.number="reconstruction.bridgeMinutes"
                  type="number"
                  min="30"
                  max="1440"
                  step="1"
                  required
              /></label>
              <small class="muted"
                >Bridge matching location fixes up to this limit when there is
                no contradictory evidence. 30 restores the original conservative
                behavior.</small
              >
              <label
                >Current-place freshness (minutes)<input
                  v-model.number="reconstruction.ongoingMinutes"
                  type="number"
                  min="0"
                  max="1440"
                  step="1"
                  required
              /></label>
              <small class="muted"
                >How long to show a likely ongoing stay. Unconfirmed time is
                never added to totals. Set 0 to disable the hint.</small
              >
              <label
                >Maximum geofence stay (hours)<input
                  v-model.number="reconstruction.geofenceHours"
                  type="number"
                  min="1"
                  max="24"
                  step="1"
                  required
              /></label>
              <small class="muted"
                >Maximum duration of a matched enter/leave pair. These settings
                recalculate history without changing raw measurements.</small
              >
              <div class="places-actions">
                <button type="submit" :disabled="busy">
                  Save reconstruction</button
                ><button
                  type="button"
                  :disabled="busy"
                  @click="reconstruction = { ...defaultReconstruction }"
                >
                  Reset defaults
                </button>
              </div>
            </form>
          </PlacesDisclosure>
          <PlacesDisclosure
            label="Time zone"
            icon="history"
            :value="persisted.timezone"
          >
            <form class="places-form" @submit.prevent="save('timezone')">
              <label
                >Time zone<input
                  v-model.trim="timezone"
                  required
                  maxlength="80"
                  placeholder="Europe/Vienna"
              /></label>
              <button type="submit" :disabled="busy">Save time zone</button>
            </form>
          </PlacesDisclosure>
          <PlacesDisclosure
            label="Street map"
            icon="pin"
            :value="persisted.streetMap ? 'Enabled' : 'Disabled'"
          >
            <form class="places-form" @submit.prevent="save('streetMap')">
              <label class="places-check"
                ><input v-model="streetMap" type="checkbox" /> Show
                OpenStreetMap streets</label
              >
              <small class="muted"
                >New accounts default to the street map. Existing preferences
                are preserved. OpenStreetMap receives the map squares you view,
                which can reveal the area around a recorded location. dacho.me
                caches public map images on the server and draws your points and
                zones separately.</small
              >
              <button type="submit" :disabled="busy">Save settings</button>
            </form>
          </PlacesDisclosure>
        </div>
      </section>
      <section
        class="places-section places-panel dashboard-panel dashboard-inset"
      >
        <h2>Data &amp; privacy</h2>
        <div class="places-disclosures">
          <PlacesDisclosure
            label="History retention"
            icon="history"
            :value="
              persisted.retentionDays
                ? persisted.retentionDays + ' days'
                : 'Keep all'
            "
          >
            <form class="places-form" @submit.prevent="save('retentionDays')">
              <label
                >Keep history (days)<input
                  v-model="retentionDays"
                  type="number"
                  min="7"
                  max="3650"
                  placeholder="Keep all"
              /></label>
              <button type="submit" :disabled="busy">Save retention</button>
            </form>
          </PlacesDisclosure>
          <PlacesDisclosure label="Export data" icon="data">
            <div class="places-actions">
              <a href="/api/places/export?format=json" download>Export JSON</a
              ><a href="/api/places/export?format=csv" download>Export CSV</a>
            </div>
          </PlacesDisclosure>
          <PlacesDisclosure label="Privacy information" icon="security">
            <p class="muted">
              Deleted records are removed from live history. Copies may remain
              in backups until those backups expire. Revoking a device does not
              change location monitoring on the phone.
            </p>
            <p class="muted">
              Address searches send only entered text and a broad Austria
              preference to the search provider.
            </p>
          </PlacesDisclosure>
          <PlacesDisclosure label="Delete history" icon="trash">
            <form
              v-if="!deletion"
              class="places-form"
              @submit.prevent="deletion = 'range'"
            >
              <div class="places-grid two">
                <DateRangePicker
                  v-model:from="from"
                  v-model:to="to"
                  required
                  from-label="Delete from"
                />
              </div>
              <div class="places-actions">
                <button type="submit" :disabled="busy">
                  Delete date range
                </button>
                <button
                  type="button"
                  :disabled="busy"
                  @click="deletion = 'all'"
                >
                  Delete all history
                </button>
              </div>
            </form>
            <div v-else class="places-form">
              <p>
                Delete
                {{
                  deletion === "all"
                    ? "all measurements and transitions"
                    : "measurements and transitions from " +
                      from +
                      " through " +
                      to
                }}? Devices and zones stay configured.
              </p>
              <div class="places-actions">
                <button type="button" :disabled="busy" @click="erase">
                  Confirm deletion
                </button>
                <button
                  type="button"
                  :disabled="busy"
                  @click="deletion = undefined"
                >
                  Cancel
                </button>
              </div>
            </div>
          </PlacesDisclosure>
        </div>
      </section>
      <slot />
    </div>
    <InlineNotice
      v-if="error && !sheet"
      class="places-full-width"
      tone="error"
      role="alert"
      >{{ error }}</InlineNotice
    >
    <p v-if="notice && !sheet" class="places-full-width" role="status">
      {{ notice }}
    </p>
  </div>
</template>

<style scoped>
.physical-devices {
  display: grid;
  gap: var(--dashboard-gap);
  min-width: 0;
}
.physical-device {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--control);
  border-radius: var(--dashboard-panel-radius);
  background: var(--bg);
  min-width: 0;
}
.physical-device-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding-bottom: 4px;
}
.physical-device-heading strong {
  font-size: 1rem;
}
.physical-device-heading small {
  display: block;
}
.physical-battery {
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  text-align: end;
}
.physical-device-sources,
.physical-device-actions {
  border-top: 1px solid var(--line);
  padding-top: 5px;
}
.device-section-label {
  display: block;
  padding: 4px;
}
.source-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--muted);
  flex: 0 0 9px;
  margin-inline: 5px;
}
.source-reporting {
  background: #438d69;
}
.physical-device .places-row {
  min-height: 40px;
}
.source-row .places-row-label strong,
.physical-device-actions strong {
  font-weight: 500;
}
.source-actions {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.geofence-progress {
  width: 100%;
  height: 6px;
  accent-color: #769bc9;
}
.connect-device {
  border: 1px dashed var(--control);
  padding-inline: 12px;
}
</style>
