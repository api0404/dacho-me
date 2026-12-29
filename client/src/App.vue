<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  KeepAlive,
  ref,
  watch,
  watchEffect,
} from "vue";
import { publicSite } from "./shared/hosts";
import { normalizePath, pageForPath, routeForPath } from "./shared/page";
import { pageTitle } from "./shared/pageTitle";
import LoadingSkeleton from "./shared/LoadingSkeleton.vue";
import PublicProfilePage from "./features/site/PublicProfilePage.vue";
import SiteHeader from "./features/site/SiteHeader.vue";
import { isWorkspace, locationUrl } from "./shared/navigation";
import { appUser, appGrants, accessReady } from "./shared/mobile/access";
import { appReady, mobile } from "./shared/mobile/runtime";
import MobileAppShell from "./shared/mobile/MobileAppShell.vue";
import CommandPalette from "./features/palette/CommandPalette.vue";
const pathname = computed(() => locationUrl.value.pathname);
const pages = {
  home: defineAsyncComponent(() => import("./features/home/HomePage.vue")),
  goals: defineAsyncComponent(() => import("./features/goals/GoalsPage.vue")),
  places: defineAsyncComponent(
    () => import("./features/places/PlacesPage.vue"),
  ),
  more: defineAsyncComponent(() => import("./features/home/MorePage.vue")),
  changelog: defineAsyncComponent(
    () => import("./features/changelog/ChangelogPage.vue"),
  ),
  profile: PublicProfilePage,
  nutrition: defineAsyncComponent(
    () => import("./features/nutrition/NutritionTracker.vue"),
  ),
  weight: defineAsyncComponent(
    () => import("./features/weight/WeightPage.vue"),
  ),
  boostcamp: defineAsyncComponent(
    () => import("./features/training/TrainingPage.vue"),
  ),
  account: defineAsyncComponent(
    () => import("./features/account/AccountPage.vue"),
  ),
  pages: defineAsyncComponent(() => import("./features/site/PagesPage.vue")),
  admin: defineAsyncComponent(() => import("./features/account/AdminPage.vue")),
  library: defineAsyncComponent(
    () => import("./features/library/LibraryPage.vue"),
  ),
  information: defineAsyncComponent(
    () => import("./features/site/SiteInformation.vue"),
  ),
  "not-found": defineAsyncComponent(
    () => import("./features/site/NotFoundPage.vue"),
  ),
};
// These workspace paths can also identify public profiles on the public host.
const publicWorkspaceSlug = computed(
  () =>
    publicSite &&
    ["/places", "/changelog"].includes(normalizePath(pathname.value)),
);
const page = computed(() =>
  publicWorkspaceSlug.value ? "profile" : pageForPath(pathname.value),
);
const accessKey = ref(0);
watch(
  [() => appUser.value?.id, () => JSON.stringify(appGrants.value)],
  ([id, grants], [previousId, previousGrants]) => {
    if (
      previousId &&
      (id !== previousId || (previousGrants && grants !== previousGrants))
    )
      accessKey.value++;
  },
);
const blocked = computed(() => {
  if (!accessReady.value || !appUser.value) return false;
  const route = routeForPath(pathname.value);
  if (route?.admin) return appUser.value.role !== "admin";
  const module = route?.module;
  return (
    !!module &&
    appUser.value.role !== "admin" &&
    appGrants.value?.[module] === false
  );
});
const activePage = computed(() => pages[page.value]);
const routeSkeleton = computed(() => {
  if (
    (page.value === "account" && pathname.value !== "/account") ||
    pathname.value.startsWith("/support")
  )
    return "form";
  if (page.value === "weight") return "chart";
  return page.value === "library" ||
    page.value === "boostcamp" ||
    page.value === "nutrition"
    ? "cards"
    : "list";
});
const wideApp = computed(
  () => !publicWorkspaceSlug.value && isWorkspace(pathname.value),
);
watchEffect(() => {
  if (page.value !== "profile") {
    const title = pageTitle(locationUrl.value);
    if (title) document.title = title;
  }
});
watchEffect(() => {
  document.body.classList.toggle(
    "app-surface",
    wideApp.value || page.value === "account",
  );
  document.body.classList.toggle(
    "public-profile-surface",
    page.value === "profile",
  );
  document.body.classList.toggle(
    "public-entry",
    page.value === "profile" ||
      page.value === "information" ||
      (page.value === "account" && pathname.value !== "/account"),
  );
});
</script>
<template>
  <div class="site-layout" :class="{ 'site-layout-app': wideApp }">
    <SiteHeader :pathname="pathname" />
    <MobileAppShell v-if="!publicSite" />
    <CommandPalette v-if="!publicSite" />
    <main v-if="mobile && wideApp && !appReady" class="page-grid site-frame">
      <LoadingSkeleton layout="cards" label="Opening your workspace…" />
    </main>
    <main v-else-if="blocked" class="page-grid site-frame">
      <h1>Access unavailable</h1>
      <p>This section is not enabled for your account.</p>
      <a href="/account">Open Account</a>
    </main>
    <Suspense v-else>
      <KeepAlive :key="accessKey" :max="10"
        ><component
          :is="activePage"
          :key="page === 'account' ? pathname : page"
          v-bind="page === 'information' ? { pathname } : {}"
      /></KeepAlive>
      <template #fallback>
        <main v-if="page === 'profile'" class="route-profile-skeleton">
          <LoadingSkeleton layout="profile" label="Loading profile…" />
        </main>
        <main v-else class="page-grid site-frame">
          <div class="skeleton-block skeleton-heading" aria-hidden="true"></div>
          <div class="page-body">
            <LoadingSkeleton :layout="routeSkeleton" label="Loading page…" />
          </div>
        </main>
      </template>
    </Suspense>
    <footer class="site-footer site-frame">
      <a href="/privacy">Privacy</a>
      <a href="/support">Support</a>
    </footer>
  </div>
</template>

<style>
.site-footer {
  display: flex;
  gap: 18px;
  padding-block: 18px;
  margin-top: clamp(14px, 3vw, 32px);
  border-top: 1px solid var(--line);
}
.site-footer a {
  color: var(--muted);
  font-size: 0.875rem;
}
.site-footer a:is(:hover, :focus-visible) {
  color: var(--text);
}
</style>
