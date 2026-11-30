<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { ApiError, apiJson } from "../../shared/api";
import type { PublicProfile } from "../../shared/types";
import CopyProfileLink from "../../shared/CopyProfileLink.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import "./public-profile.css";

const slug = location.pathname === "/" ? "" : location.pathname.replace(/^\//, "").replace(/\/$/, "");
const profile = ref<PublicProfile | null>(null);
const state = ref<"loading" | "ready" | "missing" | "error">("loading");
const imagePending = ref(true);
const imageFailed = ref(false);
const hasPortrait = computed(() => !imageFailed.value && !!(profile.value?.image || profile.value?.root));
function isHomeLink(value: string) {
  const url = new URL(value, location.origin);
  return url.hostname.replace(/^www\./, "") === "dacho.me" &&
    url.pathname === "/" && !url.search && !url.hash;
}
function setMetadata(value: PublicProfile) {
  document.title = value.root ? "Home" : value.name + " · dacho.me";
  let description = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!description) {
    description = document.createElement("meta");
    description.name = "description";
    document.head.append(description);
  }
  description.content = value.bio || `Profile of ${value.name} on dacho.me.`;
  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.append(canonical);
  }
  canonical.href = `https://dacho.me${value.path}`;
}
onMounted(async () => {
  try {
    profile.value = await apiJson<PublicProfile>(`/profile${slug ? `?slug=${encodeURIComponent(slug)}` : ""}`, { cache: "no-store" });
    setMetadata(profile.value);
    state.value = "ready";
  } catch (error) {
    state.value = error instanceof ApiError && error.status === 404 ? "missing" : "error";
    document.title = state.value === "missing" ? "Missing" : "Unavailable";
  }
});
</script>

<template>
  <div class="public-profile-page">
    <main v-if="profile" class="profile-main" :class="{ 'profile-home': profile.root }">
      <div class="portrait" :class="{ 'portrait-uncropped': hasPortrait && !imagePending && !profile.root }">
        <img
          v-if="hasPortrait"
          :class="{ 'sun-art': !profile.image, 'portrait-pending': imagePending }"
          :src="profile.image || '/sun.png'"
          alt=""
          @load="imagePending = false"
          @error="imageFailed = true"
        >
        <span v-else class="portrait-initial" aria-hidden="true">{{ profile.name.slice(0, 1).toUpperCase() }}</span>
        <span v-if="hasPortrait && imagePending" class="skeleton-block portrait-skeleton" aria-hidden="true"></span>
      </div>
      <div class="profile-details">
        <h1>{{ profile.name }}</h1>
        <p v-if="profile.bio" class="profile-bio">{{ profile.bio }}</p>
        <nav
          v-if="profile.instagram || profile.github || (profile.website && (!profile.root || !isHomeLink(profile.website))) || !profile.root"
          class="profile-links"
          aria-label="Profile links"
        >
          <a v-if="profile.instagram" :href="`https://www.instagram.com/${encodeURIComponent(profile.instagram)}/`" rel="noopener noreferrer">Instagram</a>
          <a v-if="profile.github" :href="`https://github.com/${encodeURIComponent(profile.github)}`" rel="noopener noreferrer">GitHub</a>
          <a v-if="profile.website && (!profile.root || !isHomeLink(profile.website))" :href="profile.website" rel="noopener noreferrer">Website</a>
          <a v-if="!profile.root" href="/">dacho.me</a>
        </nav>
        <nav v-if="profile.links?.length" class="profile-links profile-custom-links" aria-label="Custom links">
          <a v-for="(link, index) in profile.links" :key="index" :href="link.url"
            :class="{ 'profile-pinned-link': link.pinned }" rel="noopener noreferrer">{{ link.label }}</a>
        </nav>
        <section v-if="profile.featured?.length" class="profile-featured" aria-label="Featured items">
          <h2>Featured</h2>
          <div class="profile-feature-list">
            <a v-for="(item, index) in profile.featured" :key="index" :href="item.url" rel="noopener noreferrer">
              <strong>{{ item.label }}</strong>
              <span v-if="item.description">{{ item.description }}</span>
            </a>
          </div>
        </section>
        <CopyProfileLink v-if="!profile.root" class="profile-share" :url="'https://dacho.me' + profile.path" />
      </div>
    </main>
    <main v-else-if="state === 'missing'" class="profile-main profile-message"><h1>nothing here.</h1><p>This address has not been claimed.</p><a href="/">back home</a></main>
    <main v-else-if="state === 'error'" class="profile-main profile-message"><h1>unavailable.</h1><p>Could not load this profile right now.</p><a href="/">back home</a></main>
    <main v-else class="profile-loading"><LoadingSkeleton layout="profile" label="Loading profile…" /></main>
  </div>
</template>
