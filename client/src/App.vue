<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watchEffect } from "vue";
import { pageForPath } from "./shared/page";
import LoadingSkeleton from "./shared/LoadingSkeleton.vue";
import SiteHeader from "./features/site/SiteHeader.vue";
const pathname = ref(window.location.pathname);
const onPopState = () => {
  pathname.value = window.location.pathname;
};
window.addEventListener("popstate", onPopState);
onBeforeUnmount(() => window.removeEventListener("popstate", onPopState));
const pages = {
  profile: defineAsyncComponent(() => import("./features/site/PublicProfilePage.vue")),
  nutrition: defineAsyncComponent(
    () => import("./features/nutrition/NutritionTracker.vue"),
  ),
  weight: defineAsyncComponent(() => import("./features/weight/WeightPage.vue")),
  boostcamp: defineAsyncComponent(() => import("./features/training/TrainingPage.vue")),
  account: defineAsyncComponent(
    () => import("./features/account/AccountPage.vue"),
  ),
  pages: defineAsyncComponent(() => import("./features/site/PagesPage.vue")),
  admin: defineAsyncComponent(() => import("./features/account/AdminPage.vue")),
  library: defineAsyncComponent(
    () => import("./features/library/LibraryPage.vue"),
  ),
  information: defineAsyncComponent(() => import("./features/site/SiteInformation.vue")),
  "not-found": defineAsyncComponent(
    () => import("./features/site/NotFoundPage.vue"),
  ),
};
const page = computed(() => pageForPath(pathname.value));
const activePage = computed(() => pages[page.value]);
const routeSkeleton = computed(() => {
  if ((page.value === "account" && pathname.value !== "/account") || pathname.value.startsWith("/support")) return "form";
  if (page.value === "weight") return "chart";
  return page.value === "library" || page.value === "boostcamp" || page.value === "nutrition" ? "cards" : "list";
});
const wideApp = computed(() =>
  ["nutrition", "weight", "boostcamp", "library", "admin", "pages"].includes(page.value) || pathname.value === "/account",
);
watchEffect(() => {
  document.body.classList.toggle("app-surface", wideApp.value || page.value === "account");
  document.body.classList.toggle("public-profile-surface", page.value === "profile");
});
</script>
<template>
  <div class="site-layout" :class="{ 'site-layout-app': wideApp }">
    <SiteHeader :pathname="pathname" />
    <Suspense>
      <component :is="activePage" v-bind="page === 'information' ? { pathname } : {}" />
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
.site-footer { display: flex; gap: 18px; padding-block: 18px; margin-top: clamp(14px, 3vw, 32px); border-top: 1px solid var(--line); }
.site-footer a { color: var(--muted); font-size: .875rem; }
.site-footer a:is(:hover, :focus-visible) { color: var(--text); }
</style>
