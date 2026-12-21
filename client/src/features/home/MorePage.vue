<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import AccountMenu from "../../shared/mobile/AccountMenu.vue";
import { appUser, loadAccess } from "../../shared/mobile/access";
import { locationUrl } from "../../shared/navigation";
import { signInUrl } from "../../shared/session";
const Timeline = defineAsyncComponent(
  () => import("../timeline/TimelinePage.vue"),
);
const timeline = computed(
  () =>
    locationUrl.value.searchParams.get("view") === "timeline" &&
    !locationUrl.value.searchParams.has("settings"),
);
const Analytics = defineAsyncComponent(
  () => import("../analytics/AnalyticsPage.vue"),
);
const analytics = computed(
  () =>
    locationUrl.value.searchParams.get("view") === "analytics" &&
    !locationUrl.value.searchParams.has("settings"),
);
const Journal = defineAsyncComponent(
  () => import("../journal/JournalPage.vue"),
);
const journal = computed(
  () =>
    locationUrl.value.searchParams.get("view") === "journal" &&
    !locationUrl.value.searchParams.has("settings"),
);
const DigitalActivity = defineAsyncComponent(
  () => import("../digital-activity/DigitalActivityPage.vue"),
);
const digital = computed(
  () =>
    locationUrl.value.searchParams.get("view") === "digital-activity" &&
    !locationUrl.value.searchParams.has("settings"),
);
const Settings = defineAsyncComponent(
  () => import("../settings/SettingsPage.vue"),
);
const area = computed(
  () => locationUrl.value.searchParams.get("settings") || "",
);
const error = ref("");
async function load() {
  try {
    await loadAccess();
    if (!appUser.value) location.replace(signInUrl(true));
  } catch {
    error.value = "Could not check your session. Reconnect and retry.";
  }
}
onMounted(load);
</script>
<template>
  <Settings v-if="area" />
  <Timeline v-else-if="timeline" />
  <Analytics v-else-if="analytics" />
  <DigitalActivity v-else-if="digital" />
  <Journal v-else-if="journal" />
  <main v-else class="account-page dashboard-page page-grid site-frame">
    <PageHeader title="More" />
    <div class="page-body dashboard-stack">
      <p v-if="error" role="alert">
        {{ error }} <button type="button" @click="load">Retry</button>
      </p>
      <section
        v-else
        class="dashboard-panel dashboard-inset"
        aria-label="Your tools"
      >
        <AccountMenu />
      </section>
      <p class="muted">
        <a href="/privacy">Privacy</a> · <a href="/support">Support</a>
      </p>
    </div>
  </main>
</template>
