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
import type { IconName } from "../../shared/icons";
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
const allowed = (key: string) =>
  appUser.value?.role === "admin" ||
  appGrants.value?.[key as "nutrition"] === true;
const boostcampStatus = ref("Checking…"),
  healthStatus = ref("Checking…"), skilineStatus = ref("Checking…");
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
const groups = computed(() =>
  [
    {
      label: "Account",
      rows: [
        row("profile", "Profile", "Name, photo, email", "account"),
        row("general", "General", accountTimezone.value, "account"),
        row(
          "appearance",
          "Appearance",
          appearance.value[0].toUpperCase() + appearance.value.slice(1),
          "appearance",
        ),
        row("security", "Security", "Password and sessions", "security"),
      ],
    },
    {
      label: "Tracking",
      rows: [
        allowed("nutrition")
          ? row(
              "nutrition",
              "Nutrition",
              "Daily calorie and macro targets",
              "nutrition",
            )
          : null,
        allowed("weight")
          ? row("body", "Body", "Weight target and measurements", "weight")
          : null,
        allowed("boostcamp")
          ? row(
              "activity",
              "Activity",
              "Training plan and preferences",
              "activity",
            )
          : null,
      ].filter(Boolean),
    },
    {
      label: "Connected services",
      rows: [
        allowed("boostcamp")
          ? row("boostcamp", "Boostcamp", boostcampStatus.value, "training")
          : null,
        allowed("boostcamp")
          ? row("apple-health", "Apple Health", healthStatus.value, "health")
          : null,
        allowed("boostcamp") ? row("skiline", "Skiline", skilineStatus.value, "activity") : null,
        row(
          "notion",
          "Notion",
          "Tracker exports and command inbox",
          "notion",
        ),
        row(
          "integrations",
          "Integrations & API access",
          allowed("files")
            ? "AI assistants, upload keys, ShareX"
            : "AI assistant access",
          "integrations",
        ),
      ].filter(Boolean),
    },
    {
      label: "Data",
      rows: [
        row("data", "Data & privacy", "Exports and account management", "data"),
      ],
    },
  ].filter((group) => group.rows.length),
);
function row(key: string, title: string, description: string, icon: IconName) {
  return { key, title, description, icon };
}
const selection = computed(() =>
  groups.value
    .flatMap((group) => group.rows)
    .find((item) => item?.key === area.value),
);
const access = computed(() => !!selection.value || area.value === "all");
async function load() {
  await loadAccess();
  const tasks: Promise<unknown>[] = [];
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
    boostcampStatus.value = healthStatus.value = "Status unavailable";
  }
}
onMounted(() => {
  void refresh();
});
watch(area, () => {
  if (area.value === "all") void refresh();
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
                :href="'/more?settings=' + item.key"
                :title="item.title"
                :description="item.description"
                :icon="item.icon"
                :selected="area === item.key"
                :compact="area !== 'all'"
            /></template>
          </div>
        </section>
      </nav>
      <div v-if="area !== 'all'" class="settings-detail" :key="area">
        <p v-if="!access">Access unavailable.</p>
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
          v-else-if="area === 'integrations'"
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
