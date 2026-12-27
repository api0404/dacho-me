<script setup lang="ts">
import "./digital-activity.css";
import DigitalTimeDistribution from "./DigitalTimeDistribution.vue";
import DigitalDeviceCoverage from "./DigitalDeviceCoverage.vue";
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import "../../shared/tracker-layout.css";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import { appUser, appGrants, loadAccess } from "../../shared/mobile/access";
import { signInUrl } from "../../shared/session";
import { locationUrl, navigate } from "../../shared/navigation";
import DigitalPairingPanel from "./DigitalPairingPanel.vue";
import DigitalActivityEvidence from "./DigitalActivityEvidence.vue";
import DigitalDeviceTimeline from "./DigitalDeviceTimeline.vue";
import DigitalCategorySheet from "./DigitalCategorySheet.vue";
import DigitalDailyBars from "./DigitalDailyBars.vue";
import DigitalDeviceSettings from "./DigitalDeviceSettings.vue";
import DigitalHistoryControls from "./DigitalHistoryControls.vue";
import DigitalHistoryTimeline from "./DigitalHistoryTimeline.vue";
import DigitalPrivacySettings from "./DigitalPrivacySettings.vue";
import DigitalRecentActivity from "./DigitalRecentActivity.vue";
import DigitalRuleSettings from "./DigitalRuleSettings.vue";
import DigitalSummary from "./DigitalSummary.vue";
import {
  maxRules,
  mergeSpans,
  noTimelineFilters,
  summedTime,
  uncertaintyLabel,
  withRule,
  type Basis,
} from "./activity-model";
import { isPastDay, shift, useHistoryRange } from "./history-range";
import { dateTime, displayDay, duration } from "./report-format";
import type { Config, Device, Report, Rule, Span } from "./types";
const props = defineProps<{
  settingsSection?: "devices" | "rules" | "privacy";
}>();
const showSettingsSection = (section: "devices" | "rules" | "privacy") =>
  !props.settingsSection || props.settingsSection === section;
const config = ref<Config>(),
  report = ref<Report>(),
  busy = ref(false),
  loading = ref(false),
  error = ref(""),
  notice = ref("");
const access = ref(false),
  checkingAccess = ref(true);
const root = "/more?view=digital-activity";
const tabs = ["Overview", "History", "Settings"] as const;
const tab = computed(() =>
  props.settingsSection || locationUrl.value.hash.startsWith("#pair:")
    ? "Settings"
    : (tabs.find(
        (item) => "#" + item.toLowerCase() === locationUrl.value.hash,
      ) ?? "Overview"),
);
const weekReport = ref<Report>();
const zone = ref("Europe/Vienna"),
  retention = ref(365),
  device = ref("");
const range = useHistoryRange(zone, locationUrl.value.searchParams.get("day"));
const { today, selectedDay } = range;
const from = computed(() =>
  tab.value === "Overview" ? today.value : range.from.value,
);
const to = computed(() =>
  tab.value === "Overview" ? today.value : range.to.value,
);
const singleDay = computed(() => from.value === to.value);
const query = computed(() =>
  new URLSearchParams({
    from: from.value,
    to: to.value,
    ...(tab.value === "History" && device.value
      ? { device: device.value }
      : {}),
    ...(tab.value === "History" && includeRevoked.value
      ? { includeRevoked: "true" }
      : {}),
  }).toString(),
);
const exportHref = computed(
  () =>
    "/api/digital-activity/export?" +
    new URLSearchParams({ from: from.value, to: to.value }),
);
const includeRevoked = ref(false);
const group = ref<"Category" | "App" | "Domain">("Category");
const basis = ref<Basis>("estimated");
const mergedSpans = computed(() => mergeSpans(report.value?.lanes ?? []));
const recent = computed(() =>
  mergedSpans.value
    .filter(
      (s) =>
        s.state === "active" || (basis.value === "estimated" && s.inferred),
    )
    .slice()
    .sort((a, b) => b.end - a.end)
    .slice(0, 6),
);
const timelineFilters = ref(noTimelineFilters());
const deviceName = (id: string) =>
  config.value?.devices.find((d) => d.id === id)?.label ?? "Device";
const latestSync = computed(
  () =>
    config.value?.devices
      .filter((d) => !d.revokedAt && d.lastSuccessAt)
      .map((d) => d.lastSuccessAt!)
      .sort()
      .at(-1) ?? null,
);
const categorySheet = ref<InstanceType<typeof DigitalCategorySheet>>();
function categorizeSpan(span: Span) {
  if (span.domain) categorySheet.value?.open("domain", span.domain);
  else if (span.app) categorySheet.value?.open("app", span.app);
}
async function saveCategory(
  target: { kind: "app" | "domain"; pattern: string },
  category: string,
) {
  await action(async () => {
    try {
      const latest = await apiJson<Config>("/digital-activity/config", {
        cache: "no-store",
      });
      const updated = withRule(latest.rules ?? [], { ...target, category });
      if (updated.length > maxRules) {
        categorySheet.value?.fail(
          "The rule limit has been reached. Remove an existing rule first.",
        );
        return;
      }
      await apiJson("/digital-activity/rules", {
        method: "PUT",
        body: JSON.stringify(updated),
      });
      config.value = { ...latest, rules: updated };
      categorySheet.value?.finish();
      await loadReport();
      notice.value = "Category saved for past and future activity.";
    } catch (e) {
      categorySheet.value?.fail(
        e instanceof Error ? e.message : "Could not save category.",
      );
    }
  });
}
const pairCode = ref("");
const pairRequest = ref<{ browserEnabled: boolean }>();
const pairLabel = ref(""),
  pairConsent = ref(false);
const downloadHref = "/api/digital-activity/download";
const issued = ref<{ id: string; token: string }>(),
  selectedSpan = ref<Span>();
let requestVersion = 0,
  controller: AbortController | undefined;
const activeDevices = computed(
  () => config.value?.devices.filter((d) => !d.revokedAt) ?? [],
);
const revokedDevices = computed(
  () => config.value?.devices.filter((d) => d.revokedAt) ?? [],
);
const visibleDevices = computed(() =>
  (tab.value === "History" && includeRevoked.value
    ? [...activeDevices.value, ...revokedDevices.value]
    : activeDevices.value
  ).filter(
    (d) => tab.value !== "History" || !device.value || d.id === device.value,
  ),
);
const lanes = computed(() =>
  visibleDevices.value.map((d) => ({
    device: d,
    spans: report.value?.lanes.filter((s) => s.device === d.id) ?? [],
  })),
);
const clock = (value: number) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: zone.value,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(value);
const spanLabel = (s: Span) =>
  [
    clock(s.start) + "–" + clock(s.end),
    s.state === "unknown" ? uncertaintyLabel(s) : s.state,
    s.app,
    s.domain,
  ]
    .filter(Boolean)
    .join(" · ");
async function loadConfig() {
  const data = await apiJson<Config>("/digital-activity/config", {
    cache: "no-store",
  });
  config.value = data;
  if (
    device.value &&
    !data.devices.some(
      (d) => d.id === device.value && (includeRevoked.value || !d.revokedAt),
    )
  )
    device.value = "";
  zone.value = data.settings.timezone;
  today.value = range.localToday();
  retention.value = data.settings.retentionDays;
}
async function loadReport() {
  if (!access.value || !config.value || tab.value === "Settings" || !active)
    return;
  if (!visibleDevices.value.length) {
    requestVersion++;
    controller?.abort();
    report.value = undefined;
    weekReport.value = undefined;
    loading.value = false;
    return;
  }
  controller?.abort();
  controller = new AbortController();
  const version = ++requestVersion;
  loading.value = true;
  error.value = "";
  selectedSpan.value = undefined;
  report.value = undefined;
  weekReport.value = undefined;
  try {
    const signal = controller.signal;
    const weekly = new URLSearchParams({
      from: shift(today.value, -6),
      to: today.value,
    });
    const [data, week] = await Promise.all([
      apiJson<Report>("/digital-activity/overview?" + query.value, {
        cache: "no-store",
        signal,
      }),
      tab.value === "Overview"
        ? apiJson<Report>("/digital-activity/overview?" + weekly, {
            cache: "no-store",
            signal,
          }).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    if (version === requestVersion) {
      report.value = data;
      weekReport.value = week;
    }
  } catch (e) {
    if (version === requestVersion)
      error.value = e instanceof Error ? e.message : "Could not load activity.";
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}
async function initialize() {
  checkingAccess.value = true;
  error.value = "";
  try {
    await loadAccess();
    if (!active) return;
    if (!appUser.value) {
      location.replace(signInUrl(true));
      return;
    }
    access.value =
      appUser.value.role === "admin" ||
      appGrants.value?.digital_activity === true;
    if (!access.value) return;
    await loadConfig();
    selectedDay.value = range.localToday();
    if (!props.settingsSection) await loadPairing();
    await loadReport();
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : "Could not open Digital Activity.";
  } finally {
    checkingAccess.value = false;
  }
}
async function action(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await work();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Request failed.";
  } finally {
    busy.value = false;
  }
}
async function loadPairing() {
  const match = /^#pair:([A-Za-z0-9_-]{43})$/.exec(location.hash);
  if (!match) return;
  pairCode.value = match[1];
  pairConsent.value = false;
  pairRequest.value = undefined;
  try {
    const details = await apiJson<{ browserEnabled: boolean }>(
      "/digital-activity/pairing/details",
      {
        method: "POST",
        body: JSON.stringify({ code: match[1] }),
      },
    );
    if (active && location.hash === "#pair:" + match[1])
      pairRequest.value = details;
  } catch (e) {
    notice.value =
      e instanceof Error ? e.message : "Could not load the pairing request.";
  }
}
function clearPairing() {
  pairCode.value = "";
  pairRequest.value = undefined;
  pairConsent.value = false;
  pairLabel.value = "";
}
function closePairing() {
  clearPairing();
  navigate(root + "#settings", { replace: true });
}
async function approvePairing() {
  await action(async () => {
    await apiJson("/digital-activity/pairing/approve", {
      method: "POST",
      body: JSON.stringify({
        code: pairCode.value,
        label: pairLabel.value,
        consent: pairConsent.value,
      }),
    });
    closePairing();
    await loadConfig();
    notice.value =
      "Device paired. Return to the Windows client to finish setup.";
  });
}
async function rotate(d: Device) {
  if (
    !confirm(
      "Pause the bridge first. Replace this credential using Rotate token in the Windows client, then resume. If local revision state is lost, create a new device instead.",
    )
  )
    return;
  await action(async () => {
    issued.value = await apiJson(
      "/digital-activity/devices/" + d.id + "/rotate",
      { method: "POST" },
    );
    await loadConfig();
  });
}
async function revoke(d: Device) {
  if (!confirm("Revoke this device? Existing history is retained.")) return;
  await action(async () => {
    await apiJson("/digital-activity/devices/" + d.id, { method: "DELETE" });
    await loadConfig();
    notice.value = "Device revoked.";
  });
}
async function browserPolicy(d: Device) {
  if (
    !d.browserEnabled &&
    !confirm(
      "Allow public hostname uploads from this device? The local bridge must also opt in.",
    )
  )
    return;
  await action(async () => {
    await apiJson("/digital-activity/devices/" + d.id + "/privacy", {
      method: "PUT",
      body: JSON.stringify({ browserEnabled: !d.browserEnabled }),
    });
    await loadConfig();
    notice.value = "Browser policy saved; existing history is unchanged.";
  });
}
async function changeRules(update: (rules: Rule[]) => Rule[], message: string) {
  let saved = false;
  await action(async () => {
    // Another device may have changed the rules since this page was opened.
    const latest = await apiJson<Config>("/digital-activity/config", {
      cache: "no-store",
    });
    await apiJson("/digital-activity/rules", {
      method: "PUT",
      body: JSON.stringify(update(latest.rules ?? [])),
    });
    saved = true;
    await loadConfig();
    await loadReport();
    notice.value = message;
  });
  return saved;
}
async function save() {
  await action(async () => {
    if (
      retention.value < (config.value?.settings.retentionDays ?? 365) &&
      !confirm("Shorten retention and permanently delete older remote history?")
    )
      return;
    await apiJson("/digital-activity/settings", {
      method: "PUT",
      body: JSON.stringify({
        retentionDays: retention.value,
      }),
    });
    await loadConfig();
    selectedDay.value = range.localToday();
    await loadReport();
    notice.value = "Settings saved.";
  });
}
async function erase() {
  if (
    !confirm(
      "Permanently delete remote activity for all devices in the selected date range? Intersecting UTC-hour partitions are removed, and future retries of those hours are rejected. Local ActivityWatch data remains.",
    )
  )
    return;
  await action(async () => {
    await apiJson("/digital-activity/history", {
      method: "DELETE",
      body: JSON.stringify({ from: from.value, to: to.value, confirm: true }),
    });
    await loadReport();
    notice.value = "Remote history deleted.";
  });
}
async function copy() {
  if (!issued.value) return;
  try {
    await navigator.clipboard.writeText(issued.value.token);
    notice.value = "Token copied.";
  } catch {
    notice.value = "Select and copy the token manually.";
  }
}
let active = false;
function refresh() {
  if (active) {
    void loadConfig()
      .then(loadReport)
      .catch((e) => {
        error.value =
          e instanceof Error ? e.message : "Could not refresh activity.";
      });
  }
}
function start() {
  if (active) return;
  active = true;
  window.addEventListener("dacho:resume", refresh);
  if (config.value) refresh();
  else void initialize();
}
function stop() {
  if (!active) return;
  active = false;
  requestVersion++;
  controller?.abort();
  issued.value = undefined;
  window.removeEventListener("dacho:resume", refresh);
}
watch([tab, query], () => {
  if (config.value && !checkingAccess.value && tab.value !== "Settings")
    void loadReport();
});
watch(tab, (next, previous) => {
  categorySheet.value?.hide();
  selectedSpan.value = undefined;
  if (next === "Settings") {
    requestVersion++;
    controller?.abort();
    loading.value = false;
  } else if (previous === "Settings") {
    issued.value = undefined;
  }
});
watch(
  () => locationUrl.value.searchParams.get("day"),
  (day) => {
    if (tab.value === "History" && isPastDay(day, today.value)) {
      selectedDay.value = day;
      range.period.value = "day";
    }
  },
);
watch(locationUrl, () => {
  if (props.settingsSection) return;
  if (locationUrl.value.searchParams.get("view") !== "digital-activity") {
    issued.value = undefined;
    clearPairing();
    requestVersion++;
    controller?.abort();
  } else if (
    config.value &&
    /^#pair:[A-Za-z0-9_-]{43}$/.test(locationUrl.value.hash)
  ) {
    if (locationUrl.value.hash !== "#pair:" + pairCode.value)
      void loadPairing();
  } else if (pairCode.value) clearPairing();
});
onMounted(start);
onActivated(start);
onDeactivated(stop);
onUnmounted(stop);
</script>

<template>
  <component
    :is="settingsSection ? 'div' : 'main'"
    class="digital-page dashboard-page page-grid site-frame"
    :class="{ 'settings-embedded': settingsSection }"
  >
    <PageHeader v-if="!settingsSection" title="Digital Activity" />
    <PageTabs v-if="!settingsSection" label="Digital Activity">
      <a
        v-for="item in tabs"
        :key="item"
        :href="root + '#' + item.toLowerCase()"
        :aria-current="tab === item ? 'page' : undefined"
        >{{ item }}</a
      >
    </PageTabs>
    <div
      class="page-body dashboard-stack tracker-content"
      :class="{ 'digital-history-content': tab === 'History' }"
    >
      <InlineNotice v-if="error" tone="error" role="alert"
        >{{ error }}
        <button type="button" @click="initialize">Retry</button></InlineNotice
      >
      <InlineNotice v-if="notice" role="status">{{ notice }}</InlineNotice>
      <LoadingSkeleton
        v-if="checkingAccess || (access && !config && !error)"
        layout="list"
        label="Loading Digital Activity…"
      />
      <p v-else-if="!access && !error">
        Digital Activity is available to enabled accounts only.
      </p>
      <template v-if="config && access">
        <DigitalCategorySheet
          ref="categorySheet"
          :rules="config.rules ?? []"
          :categories="report?.categories ?? []"
          :busy="busy"
          @save="saveCategory"
        />
        <DigitalPairingPanel
          v-if="pairCode"
          v-model:label="pairLabel"
          v-model:consent="pairConsent"
          :pair-code="pairCode"
          :pair-request="pairRequest"
          :busy="busy"
          @approve="approvePairing"
          @close="closePairing"
        />

        <template v-if="tab !== 'Settings'">
          <section
            v-if="!visibleDevices.length"
            class="tracker-section tracker-panel dashboard-panel dashboard-inset"
          >
            <h2>
              {{
                revokedDevices.length
                  ? "No active devices"
                  : "No enrolled devices"
              }}
            </h2>
            <p v-if="revokedDevices.length">
              Disconnected devices are excluded. Include them in History filters
              to view their saved data.
            </p>
            <p v-else>
              Connect an ActivityWatch bridge on a computer to start collecting
              usage.
            </p>
            <div class="tracker-actions">
              <a :href="root + '#settings'">Set up a device</a
              ><a :href="downloadHref" download="DachoActivitySetup.exe"
                >Download Client for this Device</a
              >
            </div>
          </section>
          <DigitalHistoryControls
            v-if="tab === 'History'"
            v-model:device="device"
            v-model:include-revoked="includeRevoked"
            :range="range"
            :active-devices="activeDevices"
            :revoked-devices="revokedDevices"
          />
          <LoadingSkeleton
            v-if="loading && visibleDevices.length"
            layout="list"
            label="Loading activity…"
          />
          <template v-else-if="report && visibleDevices.length">
            <div
              v-if="tab === 'Overview'"
              class="dashboard-panels tracker-columns digital-overview-layout"
            >
              <div class="dashboard-stack tracker-column">
                <section
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <div class="tracker-entry">
                    <div>
                      <h2>Today</h2>
                      <small
                        >{{
                          displayDay(today, { day: "numeric", month: "long" })
                        }}
                        ·
                        {{
                          latestSync
                            ? "Last sync " + dateTime(latestSync)
                            : "Awaiting first sync"
                        }}</small
                      >
                    </div>
                    <button
                      type="button"
                      class="tracker-icon-button"
                      :disabled="loading"
                      aria-label="Refresh"
                      @click="refresh"
                    >
                      <AppIcon name="sync" :size="19" />
                    </button>
                  </div>
                  <DigitalSummary v-model:basis="basis" :report="report" />
                  <DigitalActivityEvidence :report="report" />
                  <p v-if="!report.hasObservations" class="muted">
                    No observed intervals. Usage is unknown, not zero.
                  </p>
                  <DigitalDeviceTimeline
                    v-model="selectedSpan"
                    :report="report"
                    :lanes="lanes"
                    :clock="clock"
                    :span-label="spanLabel"
                    :selected-device-name="
                      selectedSpan ? deviceName(selectedSpan.device) : undefined
                    "
                  />
                  <DigitalTimeDistribution
                    v-model:group="group"
                    :report="report"
                    :basis="basis"
                    :total="summedTime(report, basis)"
                    @categorize="
                      (kind, name) => categorySheet?.open(kind, name)
                    "
                  />
                </section>
              </div>
              <div class="dashboard-stack tracker-column">
                <DigitalRecentActivity
                  :spans="recent"
                  :history-href="root + '#history'"
                  :device-name="deviceName"
                  :clock="clock"
                  @categorize="categorizeSpan"
                />
                <section
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <div class="tracker-entry">
                    <h2>
                      {{
                        basis === "estimated"
                          ? "Estimated active time"
                          : "Confirmed active time"
                      }}
                    </h2>
                    <small>Last 7 days</small>
                  </div>
                  <template v-if="weekReport?.daily.length"
                    ><DigitalDailyBars
                      :days="weekReport?.daily ?? []"
                      :basis="basis"
                  /></template>
                  <p v-else class="muted">Weekly data unavailable.</p>
                </section>
                <DigitalDeviceCoverage
                  :devices="report.deviceStats"
                  :basis="basis"
                />
              </div>
            </div>
            <template v-else>
              <section
                class="tracker-section tracker-panel dashboard-panel dashboard-inset"
              >
                <DigitalSummary v-model:basis="basis" :report="report" />
                <DigitalActivityEvidence :report="report" />
                <template v-if="singleDay">
                  <DigitalDeviceTimeline
                    v-model="selectedSpan"
                    :report="report"
                    :lanes="lanes"
                    :clock="clock"
                    :span-label="spanLabel"
                    :selected-device-name="
                      selectedSpan ? deviceName(selectedSpan.device) : undefined
                    "
                  />
                </template>
                <template v-else
                  ><h2>Daily active time</h2>
                  <DigitalDailyBars
                    :days="report.daily"
                    :basis="basis" /></template
                ><small
                  >Confirmed activity requires observed not-AFK time and
                  foreground evidence. Estimated activity also includes
                  reconstructed intervals; overlapping devices count only
                  once.</small
                >
              </section>
              <div
                class="dashboard-panels tracker-columns digital-history-layout"
              >
                <DigitalHistoryTimeline
                  v-if="singleDay"
                  v-model:filters="timelineFilters"
                  :spans="mergedSpans"
                  :rules="config.rules ?? []"
                  :zone="zone"
                  :device-name="deviceName"
                  :clock="clock"
                  @categorize="categorizeSpan"
                />
                <div class="dashboard-stack tracker-column">
                  <section
                    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                  >
                    <DigitalTimeDistribution
                      v-model:group="group"
                      :report="report"
                      :basis="basis"
                      :total="summedTime(report, basis)"
                      @categorize="
                        (kind, name) => categorySheet?.open(kind, name)
                      "
                    />
                    <dl class="tracker-metrics">
                      <div>
                        <dt>AFK (device sum)</dt>
                        <dd>{{ duration(report.afk) }}</dd>
                      </div>
                      <div v-if="report.foregroundDeviceTime !== undefined">
                        <dt>Observed foreground (includes AFK)</dt>
                        <dd>{{ duration(report.foregroundDeviceTime) }}</dd>
                      </div>
                      <div>
                        <dt>Confirmed active stretches</dt>
                        <dd>{{ report.sessions }}</dd>
                      </div>
                    </dl>
                  </section>
                  <DigitalDeviceCoverage
                    :devices="report.deviceStats"
                    :basis="basis"
                  />
                </div>
              </div>
              <div class="tracker-actions digital-data-actions">
                <a :href="exportHref" download
                  >Export selected range (all devices)</a
                ><button
                  type="button"
                  class="danger"
                  :disabled="busy"
                  @click="erase"
                >
                  Delete selected range
                </button>
              </div>
            </template>
          </template>
        </template>
        <template v-else-if="!pairCode">
          <div
            :class="
              settingsSection
                ? 'dashboard-stack'
                : 'dashboard-panels tracker-columns digital-settings-layout'
            "
          >
            <DigitalDeviceSettings
              v-if="showSettingsSection('devices')"
              v-model:issued="issued"
              :active-devices="activeDevices"
              :revoked-devices="revokedDevices"
              :download-href="downloadHref"
              :busy="busy"
              @copy="copy"
              @privacy="browserPolicy"
              @rotate="rotate"
              @revoke="revoke"
            />
            <div
              v-if="
                showSettingsSection('rules') || showSettingsSection('privacy')
              "
              class="dashboard-stack tracker-column"
            >
              <DigitalRuleSettings
                v-if="showSettingsSection('rules')"
                :rules="config?.rules ?? []"
                :busy="busy"
                :change="changeRules"
              />
              <DigitalPrivacySettings
                v-if="showSettingsSection('privacy')"
                v-model="retention"
                :busy="busy"
                @save="save"
              />
            </div>
          </div>
        </template>
      </template>
    </div>
  </component>
</template>

<style scoped src="./digital-page.css"></style>
