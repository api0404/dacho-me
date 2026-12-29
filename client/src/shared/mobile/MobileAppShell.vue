<script setup lang="ts">
import { settingsEntry, settingsParent, settingsUrl } from "../settings";
import { pageForPath } from "../page";
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { appUser, appGrants, loadAccess } from "./access";
import { appReady, mobile, standalone } from "./runtime";
import {
  contextualBack,
  isWorkspace,
  locationUrl,
  navigate,
  rememberUser,
  sectionFor,
  switchTab,
  tabHref,
} from "../navigation";
import { exportActions } from "./pageActions";
import { currentToast, toast } from "./toast";
import { pendingMutations } from "../pending";
import { usePullToRefresh } from "./usePullToRefresh";
import AppIcon from "./AppIcon.vue";
import AppSheet from "./AppSheet.vue";
import AccountButton from "./AccountButton.vue";
import JsonExportButton from "../JsonExportButton.vue";
import FitnessUploadProgress from "../../features/fitness-media/FitnessUploadProgress.vue";
import { openPalette } from "../../features/palette/control";
import { fitnessTransfers } from "../../features/fitness-media/transfers";

const sheet = ref(false);
const keyboard = ref(false);
const offline = ref(!navigator.onLine);
const active = computed(
  () => mobile.value && isWorkspace(locationUrl.value.pathname),
);
const showTransfers = computed(
  () =>
    !!appUser.value &&
    isWorkspace(locationUrl.value.pathname) &&
    fitnessTransfers.value.length > 0,
);
const { pull, refreshing } = usePullToRefresh(
  () => active.value && standalone.value,
  () =>
    appReady.value &&
    !!appUser.value &&
    !offline.value &&
    !keyboard.value &&
    !sheet.value &&
    !pendingMutations.value &&
    !document.querySelector("dialog[open]") &&
    !document.activeElement?.matches("input,textarea,select,[contenteditable]"),
);
const section = computed(() => sectionFor(locationUrl.value.pathname));
const currentPage = computed(() => pageForPath(locationUrl.value.pathname));
const digitalView = computed(
  () =>
    locationUrl.value.pathname === "/more" &&
    locationUrl.value.searchParams.get("view") === "digital-activity",
);
const analyticsView = computed(
  () =>
    locationUrl.value.pathname === "/more" &&
    locationUrl.value.searchParams.get("view") === "analytics",
);
const journalView = computed(
  () =>
    locationUrl.value.pathname === "/more" &&
    locationUrl.value.searchParams.get("view") === "journal" &&
    !locationUrl.value.searchParams.has("settings"),
);
const timelineView = computed(
  () =>
    locationUrl.value.pathname === "/more" &&
    locationUrl.value.searchParams.get("view") === "timeline" &&
    !locationUrl.value.searchParams.has("settings"),
);
const label = computed(() =>
  timelineView.value
    ? "Timeline"
    : journalView.value
      ? "Journal"
      : analyticsView.value
        ? "Analytics"
        : digitalView.value
          ? "Digital Activity"
          : (
              {
                goals: "Goals",
                home: "Home",
                more: "More",
                changelog: "Changelog",
                places: "Places",
                pages: "Pages",
                admin: "Admin",
                library: "Files",
                nutrition: "Nutrition",
                weight: "Body",
                boostcamp: "Activity",
                account:
                  locationUrl.value.pathname === "/pages"
                    ? "Pages"
                    : locationUrl.value.pathname === "/admin"
                      ? "Admin"
                      : "Account",
              } as Record<string, string>
            )[currentPage.value] || "dacho.me",
);
const roots: Record<string, string> = {
  goals: "/goals",
  home: "/home",
  more: "/more",
  library: "/files",
  nutrition: "/nutrition",
  weight: "/weight",
  boostcamp: "/training",
  account: "/account",
};
const settingsArea = computed(() =>
  locationUrl.value.searchParams.get("settings"),
);
const root = computed(() =>
  settingsArea.value
    ? settingsArea.value === "all"
      ? "/more"
      : settingsUrl(settingsParent(settingsArea.value))
    : locationUrl.value.searchParams.has("session")
      ? "/training#sessions"
      : locationUrl.value.searchParams.has("exercise")
        ? "/training#exercises"
        : roots[section.value] || "/more",
);
const deep = computed(
  () =>
    timelineView.value ||
    journalView.value ||
    analyticsView.value ||
    digitalView.value ||
    locationUrl.value.searchParams.has("goal") ||
    !!settingsArea.value ||
    ["/files", "/account", "/admin", "/pages", "/places"].includes(
      locationUrl.value.pathname,
    ) ||
    locationUrl.value.pathname === "/training/settings" ||
    currentPage.value === "changelog" ||
    !!locationUrl.value.searchParams.get("session") ||
    !!locationUrl.value.searchParams.get("exercise"),
);
const activityRoot = computed(
  () =>
    currentPage.value === "boostcamp" &&
    !deep.value &&
    !locationUrl.value.searchParams.has("sportSession") &&
    !locationUrl.value.searchParams.has("day") &&
    [
      "",
      "#overview",
      "#sessions",
      "#all-sessions",
      "#workouts",
      "#program",
    ].includes(locationUrl.value.hash) &&
    !["activity", "movement", "exercises", "media", "occupancy"].includes(
      locationUrl.value.searchParams.get("view") || "",
    ),
);
const title = computed(() =>
  settingsArea.value
    ? settingsArea.value === "all"
      ? "Settings"
      : settingsEntry(settingsArea.value)?.title || "Settings"
    : locationUrl.value.searchParams.has("session")
      ? "Sessions"
      : locationUrl.value.searchParams.has("exercise")
        ? "Exercise"
        : label.value,
);
const tabs = computed(() =>
  [
    {
      label: "Home",
      section: "home",
      path: "/home",
      grant: true,
      icon: "home",
    },
    {
      label: "Nutrition",
      section: "nutrition",
      path: "/nutrition",
      grant: appGrants.value?.nutrition,
      icon: "nutrition",
    },
    {
      label: "Body",
      section: "weight",
      path: "/weight",
      grant: appGrants.value?.weight,
      icon: "weight",
    },
    {
      label: "Activity",
      section: "boostcamp",
      path: "/training",
      grant: appGrants.value?.boostcamp,
      icon: "activity",
    },
    {
      label: "Goals",
      section: "goals",
      path: "/goals",
      grant: true,
      icon: "goals",
    },
  ].filter((tab) => tab.grant === true || appUser.value?.role === "admin"),
);
const exportScope = computed(() =>
  section.value === "weight"
    ? locationUrl.value.hash === "#body" ||
      locationUrl.value.searchParams.get("view") === "body"
      ? "body"
      : "weight"
    : section.value === "boostcamp"
      ? ["#activity", "#movement"].includes(locationUrl.value.hash) ||
        ["activity", "movement"].includes(
          locationUrl.value.searchParams.get("view") || "",
        )
        ? "activity"
        : "training"
      : section.value === "nutrition"
        ? "nutrition"
        : currentPage.value === "account"
          ? "account"
          : undefined,
);
const exportAvailable = computed(
  () =>
    !!exportScope.value &&
    [...exportActions.values()].includes(exportScope.value),
);
const settingsLink = computed(() =>
  section.value === "boostcamp" || section.value === "nutrition"
    ? "/more?settings=preferences"
    : section.value === "weight"
      ? "/goals"
      : undefined,
);
let lastResume = 0;
let relaxedHeight = innerHeight,
  relaxedWidth = innerWidth,
  viewportFrame = 0;
function scheduleViewport() {
  if (!viewportFrame)
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = 0;
      viewport();
    });
}
function viewport() {
  const focused = document.activeElement;
  const editing =
    focused instanceof HTMLElement &&
    (focused.matches(
      "input:not([type=checkbox]):not([type=radio]), textarea, select",
    ) ||
      focused.isContentEditable);
  // VisualViewport is optional. Do not use screen.height or lock body height: both
  // produce incorrect geometry with Safari toolbars and the Dynamic Island.
  const visual = window.visualViewport;
  if (relaxedWidth !== innerWidth) {
    relaxedHeight = innerHeight;
    relaxedWidth = innerWidth;
  }
  // Retain the hidden state throughout keyboard dismissal, including the blur/resize gap.
  keyboard.value = !!(
    visual &&
    (editing || keyboard.value) &&
    Math.abs(visual.scale - 1) < 0.01 &&
    Math.max(innerHeight, relaxedHeight) - visual.height > 120
  );
  if (!editing && !keyboard.value) relaxedHeight = innerHeight;
  document.documentElement.toggleAttribute("data-app-keyboard", keyboard.value);
  document.documentElement.style.setProperty(
    "--app-keyboard-inset",
    (keyboard.value && visual
      ? Math.max(0, innerHeight - visual.height - visual.offsetTop)
      : 0) + "px",
  );
  document.documentElement.style.setProperty(
    "--visual-height",
    (visual?.height || innerHeight) + "px",
  );
  document.documentElement.style.setProperty(
    "--app-visual-top",
    (visual?.offsetTop || 0) + "px",
  );
}
function connectivity() {
  offline.value = !navigator.onLine;
  if (!offline.value) {
    toast("Back online. Refreshing your current section.");
    window.dispatchEvent(new Event("dacho:resume"));
  }
}
async function resume() {
  if (!document.hidden) viewport();
  if (document.hidden || Date.now() - lastResume < 30_000) return;
  lastResume = Date.now();
  try {
    await loadAccess(true);
  } catch {
    /* Existing content and the offline state stay visible. */
  }
  window.dispatchEvent(new Event("dacho:resume"));
}
watch(
  active,
  (enabled) =>
    document.documentElement.classList.toggle("has-mobile-shell", enabled),
  { immediate: true },
);
watch(locationUrl, () => {
  sheet.value = false;
});
onMounted(async () => {
  viewport();
  window.visualViewport?.addEventListener("resize", scheduleViewport);
  window.visualViewport?.addEventListener("scroll", scheduleViewport);
  window.addEventListener("resize", scheduleViewport);
  document.addEventListener("focusin", scheduleViewport);
  document.addEventListener("focusout", scheduleViewport);
  window.addEventListener("online", connectivity);
  window.addEventListener("offline", connectivity);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  try {
    await loadAccess();
    if (appUser.value) rememberUser(appUser.value.id);
  } catch {
    /* The current page renders its own recovery action. */
  } finally {
    appReady.value = true;
  }
});
onBeforeUnmount(() => {
  cancelAnimationFrame(viewportFrame);
  window.visualViewport?.removeEventListener("resize", scheduleViewport);
  window.visualViewport?.removeEventListener("scroll", scheduleViewport);
  window.removeEventListener("resize", scheduleViewport);
  document.removeEventListener("focusin", scheduleViewport);
  document.removeEventListener("focusout", scheduleViewport);
  window.removeEventListener("online", connectivity);
  window.removeEventListener("offline", connectivity);
  document.removeEventListener("visibilitychange", resume);
  window.removeEventListener("pageshow", resume);
});
async function runToastAction() {
  const action = currentToast.value?.action;
  currentToast.value = undefined;
  try {
    await action?.run();
  } catch (cause) {
    toast(
      cause instanceof Error ? cause.message : "Could not finish that action.",
      "error",
    );
  }
}
</script>
<template>
  <template v-if="active">
    <header class="mobile-app-header" :class="{ 'is-standalone': standalone }">
      <AccountButton />
      <button
        v-if="deep"
        type="button"
        class="app-icon-button"
        aria-label="Back"
        @click="contextualBack(root)"
      >
        <AppIcon name="back" />
      </button>
      <h1>{{ title }}</h1>
      <a
        v-if="currentPage === 'library'"
        class="app-header-action"
        href="#upload"
        >Upload</a
      >
      <a
        v-if="activityRoot"
        class="app-icon-button"
        href="/training?action=log#all-sessions"
        aria-label="Add activity"
        ><AppIcon name="add"
      /></a>
      <button
        v-if="settingsLink || exportAvailable"
        type="button"
        class="app-icon-button"
        :aria-label="label + ' actions'"
        aria-haspopup="dialog"
        @click="sheet = true"
      >
        <AppIcon name="more" />
      </button>
    </header>
    <div
      class="app-refresh-indicator"
      :class="{ pulling: pull > 0 }"
      :style="{ blockSize: (refreshing ? 44 : pull) + 'px' }"
      :role="refreshing ? 'status' : undefined"
      :aria-hidden="!refreshing"
    >
      <div v-if="pull || refreshing" class="app-refresh-badge">
        <AppIcon v-if="!refreshing" name="sync" :size="18" />
        <span v-else class="app-refresh-spinner" aria-hidden="true"></span>
      </div>
      <span v-if="refreshing" class="visually-hidden">Refreshing page</span>
    </div>
    <div v-if="offline" class="app-offline" role="status">
      Offline · loaded content remains available. Changes need a connection.
    </div>
    <Teleport to="body"
      ><div
        v-if="appUser"
        class="mobile-tab-dock"
        :class="{ 'is-standalone': standalone }"
      >
        <button
          type="button"
          class="mobile-search-button"
          :class="{ 'keyboard-hidden': keyboard }"
          aria-label="Search"
          aria-haspopup="dialog"
          @click="openPalette"
        >
          <AppIcon name="search" />
        </button>
        <nav
          class="mobile-tab-bar"
          :class="{ 'keyboard-hidden': keyboard }"
          aria-label="Application tabs"
        >
          <a
            v-for="tab in tabs"
            :key="tab.path"
            data-app-tab
            :href="tabHref(tab.path)"
            :aria-current="section === tab.section ? 'page' : undefined"
            @click.prevent="switchTab(tab.path)"
          >
            <AppIcon :name="tab.icon" /><span>{{ tab.label }}</span>
          </a>
        </nav>
      </div></Teleport
    >
    <AppSheet :open="sheet" :title="label + ' actions'" @close="sheet = false">
      <a v-if="settingsLink" :href="settingsLink" class="app-menu-link">{{
        section === "weight" ? "Weight goals" : label + " settings"
      }}</a>
      <JsonExportButton
        v-if="exportAvailable && exportScope"
        :scope="exportScope"
        :label="exportScope === 'account' ? 'Download account JSON' : undefined"
        in-menu
      />
    </AppSheet>
  </template>
  <div
    v-if="currentToast || showTransfers"
    class="app-feedback"
    :class="{ 'with-tabs': active && appUser && !keyboard }"
  >
    <div
      v-if="currentToast"
      class="app-toast"
      :role="currentToast.tone === 'error' ? 'alert' : 'status'"
    >
      <span>{{ currentToast.message }}</span><button
        v-if="currentToast.action"
        type="button"
        @click="runToastAction"
      >
        {{ currentToast.action.label }}</button
      ><button
        type="button"
        aria-label="Dismiss notification"
        @click="currentToast = undefined"
      >
        <AppIcon name="close" :size="18" />
      </button>
    </div>
    <FitnessUploadProgress v-if="showTransfers" />
  </div>
</template>
