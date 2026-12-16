<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import { appUser, appGrants, loadAccess } from "../../shared/mobile/access";
import { locationUrl } from "../../shared/navigation";
import { appearance, setAppearance } from "../../shared/theme";
import { apiJson } from "../../shared/api";
import { accountTimezone, setCalendarTimezone } from "../../shared/calendar";
import type { BoostcampStatus } from "../boostcamp/status";
import type { ModuleGrants } from "../../shared/types";
import { settingsGroups, integrationGroups, settingsEntry, settingsHref, settingsParent, visibleSettingsGroups } from "../../shared/settings";
import type { SettingsEntry } from "../../shared/settings";
import SettingsRow from "./SettingsRow.vue";
import "./settings.css";
const Account = defineAsyncComponent(
  () => import("../account/AccountPage.vue"),
);
const Nutrition = defineAsyncComponent(
  () => import("../nutrition/NutritionTracker.vue"),
);
const Boostcamp = defineAsyncComponent(
  () => import("../boostcamp/BoostcampSettings.vue"),
);
const Skiline = defineAsyncComponent(() => import("./SkilineSettings.vue"));
const Health = defineAsyncComponent(
  () => import("../activity/ActivitySettings.vue"),
);
const Integrations = defineAsyncComponent(
  () => import("../account/AccountIntegrations.vue"),
);
const Notion = defineAsyncComponent(() => import("./NotionSettings.vue"));
const Tracking = defineAsyncComponent(() => import("./TrackingSettings.vue"));
const area = computed(
  () => locationUrl.value.searchParams.get("settings") || "all",
);
const allowed = (key: keyof ModuleGrants) =>
  appUser.value?.role === "admin" ||
  appGrants.value?.[key] === true;
const boostcampStatus = ref("Checking…"),
  healthStatus = ref("Checking…"), skilineStatus = ref("Checking…"), notionStatus = ref("Checking…");
const timezoneDraft = ref(accountTimezone.value), timezoneBusy = ref(false), timezoneNotice = ref("");
watch(accountTimezone, value => { timezoneDraft.value = value; });
async function saveTimezone() {
  timezoneBusy.value = true;
  timezoneNotice.value = "";
  try {
    const saved = await apiJson<{timezone: string}>("/account/calendar", { method:"PUT", body:JSON.stringify({timezone:timezoneDraft.value.trim()}) });
    setCalendarTimezone(saved.timezone);
    timezoneNotice.value = "Time zone saved.";
  } catch (error) {
    timezoneNotice.value = error instanceof Error ? error.message : "Could not save time zone.";
  } finally { timezoneBusy.value = false; }
}
const groups = computed(() => visibleSettingsGroups(settingsGroups, allowed));
const providers = computed(() => visibleSettingsGroups(integrationGroups, allowed));
const selection = computed(() => settingsEntry(area.value));
const access = computed(() => area.value === "all" || (!!selection.value && (!selection.value.grant || allowed(selection.value.grant))));
function description(entry: SettingsEntry) {
  if (entry.key === "general") return accountTimezone.value;
  if (entry.key === "appearance") return appearance.value[0].toUpperCase() + appearance.value.slice(1);
  const statuses: Partial<Record<SettingsEntry["key"], string>> = { boostcamp: boostcampStatus.value, "apple-health": healthStatus.value, skiline: skilineStatus.value, notion: notionStatus.value };
  return statuses[entry.key] ? entry.description + " · " + statuses[entry.key] : entry.description;
}
async function load() {
  await loadAccess();
  if (area.value !== "integrations") return;
  const tasks: Promise<unknown>[] = [];
  tasks.push(apiJson<{ enabled: boolean; connected: boolean; commands?: { error: string | null } }>("/notion-adapter", { cache: "no-store" }).then(status => {
    notionStatus.value = !status.enabled ? "Unavailable" : !status.connected ? "Disconnected" : status.commands?.error ? "Command error" : "Connected";
  }).catch(() => { notionStatus.value = "Status unavailable"; }));
  if (allowed("boostcamp")) {
    tasks.push(apiJson<{skiline:{state:string}}>("/training/sports/providers").then(v=>{skilineStatus.value=v.skiline.state.replaceAll("_"," ");}).catch(()=>{skilineStatus.value="Status unavailable";}));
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
    boostcampStatus.value = healthStatus.value = skilineStatus.value = notionStatus.value = "Status unavailable";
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
            <strong>{{ appUser?.name || "Personal account" }}</strong
            ><small>{{ appUser?.email }}</small>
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
                :selected="area === item.key || (item.key === 'integrations' && settingsParent(area) === 'integrations')"
                :compact="area !== 'all'"
            /></template>
          </div>
        </section>
      </nav>
      <div v-if="area !== 'all'" class="settings-detail" :key="area">
        <p v-if="!access">Access unavailable.</p>
        <template v-else-if="area === 'integrations'">
          <p class="muted">Manage connected services, device sources and application access.</p>
          <section v-for="group in providers" :key="group.label" class="settings-section">
            <h2>{{ group.label }}</h2>
            <div class="settings-group">
              <SettingsRow v-for="entry in group.rows" :key="entry.key"
                :href="settingsHref(entry)" :title="entry.title" :description="description(entry)" :icon="entry.icon" />
            </div>
          </section>
        </template>
        <Account
          v-else-if="
            area === 'profile' || area === 'security' || area === 'data'
          "
          :settings-panel="area"
        />
        <section v-else-if="area === 'general'" class="dashboard-panel dashboard-inset">
          <h2>Time zone</h2>
          <p class="muted">Account calendar for tracking and reports. Stored source dates and past reminders are preserved.</p>
          <form class="tracker-form" @submit.prevent="saveTimezone">
            <label>IANA time zone<input v-model.trim="timezoneDraft" required maxlength="80" placeholder="Europe/Vienna" /></label>
            <button type="submit" :disabled="timezoneBusy || timezoneDraft === accountTimezone">Save time zone</button>
          </form>
          <p v-if="timezoneNotice" role="status">{{ timezoneNotice }}</p>
        </section>
        <Nutrition v-else-if="area === 'nutrition'" settings-only />
        <Tracking
          v-else-if="area === 'body' || area === 'activity'"
          :area="area"
        />
        <Boostcamp v-else-if="area === 'boostcamp'" />
        <Health v-else-if="area === 'apple-health'" />
        <Skiline v-else-if="area === 'skiline'" />
        <Notion v-else-if="area === 'notion'" />
        <Integrations
          v-else-if="area === 'api-access'"
          :can-upload="allowed('files')"
        />
        <section
          v-else-if="area === 'appearance'"
          class="dashboard-panel dashboard-inset"
        >
          <h2>Appearance</h2>
          <div class="app-segmented">
            <button
              v-for="option in ['system', 'light', 'dark'] as const"
              :key="option"
              type="button"
              :aria-pressed="appearance === option"
              @click="setAppearance(option)"
            >
              {{ option[0].toUpperCase() + option.slice(1) }}
            </button>
          </div>
        </section>
        <section
          v-if="access && area === 'data'"
          class="dashboard-panel dashboard-inset settings-data-exports"
        >
          <h2>Tracking exports</h2>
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
        </section>
      </div>
    </div>
  </main>
</template>
