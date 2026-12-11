<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { appUser, loadAccess } from "./access";
import { locationUrl } from "../navigation";
import AppSheet from "./AppSheet.vue";
import AccountMenu from "./AccountMenu.vue";
const open = ref(false),
  failed = ref(false),
  version = ref(0);
const image = computed(() => {
  const value = appUser.value?.image;
  if (!value) return null;
  const url = new URL(value, location.origin);
  url.searchParams.set("v", String(version.value));
  return url.href;
});
function changed(event: Event) {
  if (
    /\/account\/(?:avatar|profile)/.test(
      (event as CustomEvent).detail?.path ?? "",
    )
  )
    void loadAccess(true)
      .then(() => {
        version.value++;
        failed.value = false;
      })
      .catch(() => {});
}
onMounted(() => window.addEventListener("dacho:data-changed", changed));
onUnmounted(() => window.removeEventListener("dacho:data-changed", changed));
const initials = computed(() =>
  (appUser.value?.name || "Account")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .filter((_, i, array) => i === 0 || i === array.length - 1)
    .join("")
    .toUpperCase(),
);
watch(
  () => appUser.value?.image,
  () => {
    failed.value = false;
  },
);
watch(locationUrl, () => {
  open.value = false;
});
</script>
<template>
  <button
    type="button"
    class="account-avatar-button"
    aria-label="Account menu"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click="open = true"
  >
    <img
      v-if="image && !failed"
      :src="image"
      alt=""
      @error="failed = true"
    /><span v-else aria-hidden="true">{{ initials }}</span>
  </button>
  <AppSheet :open="open" title="More" @close="open = false"
    ><AccountMenu
  /></AppSheet>
</template>
<style>
.account-avatar-button {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  min-height: 44px;
  padding: 5px;
  background: transparent;
  border: 0;
  border-radius: 50%;
  color: var(--text);
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
}
.account-avatar-button img,
.account-avatar-button > span {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  object-fit: cover;
  border-radius: 50%;
  background: var(--panel);
  border: 1px solid var(--line);
}
.account-avatar-button:active {
  opacity: 0.65;
}
.account-avatar-button:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
