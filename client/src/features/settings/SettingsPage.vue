<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import { appUser, appGrants, loadAccess } from "../../shared/mobile/access";
import { locationUrl } from "../../shared/navigation";
import { appearance } from "../../shared/theme";
import AppearanceSettings from "./AppearanceSettings.vue";
import WorkspaceDevices from "./WorkspaceDevices.vue";
import { apiJson } from "../../shared/api";
import type { BoostcampStatus } from "../boostcamp/status";
import {
  settingsGroups,
  integrationGroups,
  settingsEntry,
  settingsHref,
  settingsParent,
  settingsAllowed,
  visibleSettingsGroups,
} from "../../shared/settings";
import type { SettingsEntry, SettingsGrant } from "../../shared/settings";
import SettingsRow from "./SettingsRow.vue";
import "./settings.css";
const Account = defineAsyncComponent(
  () => import("../account/AccountPage.vue"),
);
const PlacesConfiguration = defineAsyncComponent(
  () => import("./PlacesConfiguration.vue"),
);
const DigitalConfiguration = defineAsyncComponent(
  () => import("../digital-activity/DigitalActivityPage.vue"),
);
const JournalConfiguration = defineAsyncComponent(
  () => import("./JournalConfiguration.vue"),
);
const PlaceActivityRules = defineAsyncComponent(
  () => import("../physical-activity/PlaceActivityRules.vue"),
);
const Boostcamp = defineAsyncComponent(
  () => import("../boostcamp/BoostcampSettings.vue"),
);
const Widgets = defineAsyncComponent(() => import("./WidgetSettings.vue"));
const Renpho = defineAsyncComponent(() => import("./RenphoSettings.vue"));
const School = defineAsyncComponent(() => import("./SchoolSettings.vue"));
const Skiline = defineAsyncComponent(() => import("./SkilineSettings.vue"));
const Health = defineAsyncComponent(
  () => import("../activity/ActivitySettings.vue"),
);
const Sleep = defineAsyncComponent(
  () => import("../activity/SleepSettings.vue"),
);
const Integrations = defineAsyncComponent(
  () => import("../account/AccountIntegrations.vue"),
);
const Notion = defineAsyncComponent(() => import("./NotionSettings.vue"));
const AssistantGuide = defineAsyncComponent(
  () => import("./AssistantGuideSettings.vue"),
);
const Tracking = defineAsyncComponent(() => import("./TrackingSettings.vue"));
const area = computed(
  () => locationUrl.value.searchParams.get("settings") || "all",
);
const allowed = (key: SettingsGrant) =>
  appUser.value?.role === "admin" ||
  (key !== "admin" && appGrants.value?.[key] === true);
const boostcampStatus = ref("Checking…"),
  healthStatus = ref("Checking…"),
  skilineStatus = ref("Checking…"),
  renphoStatus = ref("Checking…"),
  notionStatus = ref("Checking…");
const groups = computed(() => visibleSettingsGroups(settingsGroups, allowed));
const providers = computed(() =>
  visibleSettingsGroups(integrationGroups, allowed),
);
const selection = computed(() => settingsEntry(area.value));
const access = computed(
  () =>
    area.value === "all" ||
    (!!selection.value && settingsAllowed(selection.value, allowed)),
);
function description(entry: SettingsEntry) {
  if (entry.key === "appearance")
    return (
      appearance.value[0].toUpperCase() +
      appearance.value.slice(1) +
      " · Colors, density and surfaces"
    );
  const statuses: Partial<Record<SettingsEntry["key"], string>> = {
    boostcamp: boostcampStatus.value,
    "apple-health": healthStatus.value,
    skiline: skilineStatus.value,
    renpho: renphoStatus.value,
    notion: notionStatus.value,
  };
  return statuses[entry.key]
    ? entry.description + " · " + statuses[entry.key]
    : entry.description;
}
async function load() {
  await loadAccess();
  if (area.value !== "integrations") return;
  const tasks: Promise<unknown>[] = [];
  tasks.push(
    apiJson<{
      enabled: boolean;
      connected: boolean;
      commands?: { error: string | null };
    }>("/notion-adapter", { cache: "no-store" })
      .then((status) => {
        notionStatus.value = !status.enabled
          ? "Unavailable"
          : !status.connected
            ? "Disconnected"
            : status.commands?.error
              ? "Command error"
              : "Connected";
      })
      .catch(() => {
        notionStatus.value = "Status unavailable";
      }),
  );
  if (allowed("weight"))
    tasks.push(
      apiJson<{ state: string; lastError?: string | null }>("/weight/renpho")
        .then((v) => {
          renphoStatus.value = v.lastError
            ? "Sync failed"
            : v.state.replaceAll("_", " ");
        })
        .catch(() => {
          renphoStatus.value = "Status unavailable";
        }),
    );
  if (allowed("boostcamp")) {
    tasks.push(
      apiJson<{ skiline: { state: string } }>("/training/sports/providers")
        .then((v) => {
          skilineStatus.value = v.skiline.state.replaceAll("_", " ");
        })
        .catch(() => {
          skilineStatus.value = "Status unavailable";
        }),
    );
    tasks.push(
      apiJson<BoostcampStatus>("/boostcamp/status")
        .then((status) => {
          boostcampStatus.value = !status.boostcampConnected
            ? "Disconnected"
            : status.error
              ? "Sync failed"
              : status.running
                ? "Syncing…"
                : "Connected";
        })
        .catch(() => {
          boostcampStatus.value = "Status unavailable";
        }),
    );
    tasks.push(
      apiJson<{
        keys: { revokedAt: string | null }[];
        diagnostics: {
          successfulAt: string | null;
          result: { error?: string };
        } | null;
      }>("/activity/settings")
        .then((status) => {
          healthStatus.value = !status.keys?.some((key) => !key.revokedAt)
            ? "Setup needed"
            : status.diagnostics?.result.error
              ? "Sync failed"
              : status.diagnostics?.successfulAt
                ? "Connected"
                : "Awaiting first sync";
        })
        .catch(() => {
          healthStatus.value = "Status unavailable";
        }),
    );
  }
  await Promise.all(tasks);
}
async function refresh() {
  try {
    await load();
  } catch {
    boostcampStatus.value =
      healthStatus.value =
      skilineStatus.value =
      renphoStatus.value =
      notionStatus.value =
        "Status unavailable";
  }
}
onMounted(() => {
  void refresh();
});
watch(area, () => {
  if (area.value === "integrations" || area.value === "all") void refresh();
});
</script>
<template>
  <main class="settings-page account-page dashboard-page page-grid site-frame">
    <PageHeader
      :title="area === 'all' ? 'Settings' : selection?.title || 'Settings'"
    />
    <div
      class="page-body settings-layout"
      :class="{ 'settings-has-detail': area !== 'all' }"
    >
      <nav class="settings-navigation" aria-label="Settings">
        <div v-if="area === 'all'" class="settings-account">
          <AppIcon name="account" />
          <div>
            <strong>{{ appUser?.name || "Personal account" }}</strong><small>{{
              appUser?.email
            }}</small>
          </div>
        </div>
        <section
          v-for="group in groups"
          :key="group.label"
          class="settings-section"
        >
          <h2>{{ group.label }}</h2>
          <div class="settings-group">
            <template v-for="item in group.rows" :key="item!.key"
              ><SettingsRow
                v-if="item"
                :href="settingsHref(item)"
                :title="item.title"
                :description="description(item)"
                :icon="item.icon"
                :selected="
                  area === item.key ||
                  (item.key === 'integrations' &&
                    settingsParent(area) === 'integrations')
                "
                :compact="area !== 'all'"
            /></template>
          </div>
        </section>
      </nav>
      <div v-if="area !== 'all'" class="settings-detail" :key="area">
        <p v-if="!access">Access unavailable.</p>
        <template v-else-if="area === 'integrations'">
          <p class="muted">
            Manage connected services, device sources and application access.
          </p>
          <section
            v-for="group in providers"
            :key="group.label"
            class="settings-section"
          >
            <h2>{{ group.label }}</h2>
            <div class="settings-group">
              <SettingsRow
                v-for="entry in group.rows"
                :key="entry.key"
                :href="settingsHref(entry)"
                :title="entry.title"
                :description="description(entry)"
                :icon="entry.icon"
              />
            </div>
          </section>
        </template>
        <Account
          v-else-if="area === 'account' || area === 'data'"
          :settings-panel="area"
        />
        <Tracking v-else-if="area === 'preferences'" />
        <PlacesConfiguration
          v-else-if="area === 'places'"
          section="preferences"
        />
        <template v-else-if="area === 'activity-rules'">
          <PlaceActivityRules
            v-if="allowed('places') && allowed('boostcamp')"
            :open="true"
            inline
          />
          <DigitalConfiguration
            v-if="allowed('digital_activity')"
            settings-section="rules"
          />
        </template>
        <JournalConfiguration v-else-if="area === 'journal'" />
        <PlacesConfiguration
          v-else-if="area === 'owntracks'"
          section="devices"
        />
        <DigitalConfiguration
          v-else-if="area === 'activitywatch'"
          settings-section="devices"
        />
        <Boostcamp v-else-if="area === 'boostcamp'" />
        <Health v-else-if="area === 'apple-health'" />
        <Sleep v-else-if="area === 'sleep'" />
        <Skiline v-else-if="area === 'skiline'" />
        <Renpho v-else-if="area === 'renpho'" />
        <School v-else-if="area === 'school'" />
        <Widgets v-else-if="area === 'widgets'" />
        <AssistantGuide v-else-if="area === 'assistant-guide'" />
        <Notion v-else-if="area === 'notion'" />
        <Integrations
          v-else-if="area === 'api-access'"
          :can-upload="allowed('files')"
        />
        <AppearanceSettings v-else-if="area === 'appearance'" />
        <WorkspaceDevices v-else-if="area === 'workspace'" />
        <PlacesConfiguration
          v-if="access && area === 'data' && allowed('places')"
          section="privacy"
        />
        <DigitalConfiguration
          v-if="access && area === 'data' && allowed('digital_activity')"
          settings-section="privacy"
        />
        <section
          v-if="access && area === 'data'"
          class="dashboard-panel dashboard-inset settings-data-exports"
        >
          <h2>Tracking exports</h2>
          <div class="settings-export-list">
            <JsonExportButton
              v-if="allowed('nutrition')"
              scope="nutrition"
              label="Nutrition JSON"
            /><JsonExportButton
              v-if="allowed('weight')"
              scope="weight"
              label="Weight JSON"
            /><JsonExportButton
              v-if="allowed('weight')"
              scope="body"
              label="Measurements JSON"
            /><JsonExportButton
              v-if="allowed('boostcamp')"
              scope="training"
              label="Training JSON"
            /><JsonExportButton
              v-if="allowed('boostcamp')"
              scope="activity"
              label="Movement JSON"
            />
          </div>
        </section>
      </div>
    </div>
  </main>
</template>
