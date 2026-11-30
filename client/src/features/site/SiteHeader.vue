<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { publicSite, appSite } from "../../shared/hosts";
import SignOutButton from "../account/SignOutButton.vue";
import { appUser as user, appGrants as grants, loadAccess } from "../../shared/mobile/access";

import { lightMode, toggleLightMode } from "../../shared/theme";


const props = defineProps<{ pathname: string }>();

const sessionPending = ref(true);

const open = ref(false);
const menuButton = ref<HTMLButtonElement>();
const accountOpen = ref(false);
const accountButton = ref<HTMLButtonElement>();
const accountGroup = ref<HTMLElement>();
let desktop: MediaQueryList;
const current = (href: string) => props.pathname.replace(/\/$/, "") === href ? "page" : undefined;

function closeOutside(event: PointerEvent) {
  if (accountOpen.value && event.target instanceof Node && !accountGroup.value?.contains(event.target))
    accountOpen.value = false;
}
function closeOnFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !accountGroup.value?.contains(event.relatedTarget))
    accountOpen.value = false;
}
function resetMenus() {
  if (accountOpen.value && accountGroup.value?.contains(document.activeElement))
    menuButton.value?.focus();
  else if (open.value && document.getElementById("dacho-main-nav")?.contains(document.activeElement))
    accountButton.value?.focus();
  open.value = false;
  accountOpen.value = false;
}

onMounted(async () => {
  if (publicSite) { sessionPending.value = false; return; }
  desktop = window.matchMedia("(min-width: 740px)");
  desktop.addEventListener("change", resetMenus);
  document.addEventListener("pointerdown", closeOutside);
  try { await loadAccess(); } catch { /* Server access checks remain authoritative. */ }
  finally { sessionPending.value = false; }

});
onUnmounted(() => {
  desktop?.removeEventListener("change", resetMenus);
  document.removeEventListener("pointerdown", closeOutside);
});
watch(() => props.pathname, () => {
  open.value = false;
  accountOpen.value = false;
});

function closeMenu() {
  if (accountOpen.value) {
    accountOpen.value = false;
    accountButton.value?.focus();
    return;
  }
  if (!open.value) return;
  open.value = false;
  menuButton.value?.focus();
}
</script>

<template>
  <header class="dacho-header" @keydown.esc="closeMenu">
    <div class="dacho-header-inner site-frame">
      <a class="dacho-brand" :href="appSite ? '/home' : '/'" :aria-current="pathname === '/' ? 'page' : undefined">Nikolas Dacho</a>
      <div class="dacho-header-actions">
        <a v-if="publicSite" href="https://app.dacho.me/" class="app-header-action">Open app</a>
        <button class="dacho-theme-toggle" type="button" aria-label="Light mode" :aria-pressed="lightMode"
          :title="lightMode ? 'Switch to dark mode' : 'Switch to light mode'" @click="toggleLightMode">
          <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path v-if="lightMode" d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z" />
            <template v-else>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
            </template>
          </svg>
        </button>
        <button
          v-if="!publicSite"
          ref="menuButton"
          class="dacho-menu-toggle"
          type="button"
          aria-label="Menu"
          aria-controls="dacho-main-nav"
          :aria-expanded="open"
          @click="open = !open"
        >
          <span class="dacho-menu-icon" aria-hidden="true"><span></span><span></span><span></span></span>
        </button>
      </div>
      <nav v-if="!publicSite" id="dacho-main-nav" class="dacho-nav" :class="{ 'dacho-nav-open': open }" aria-label="Main navigation">
        <div class="dacho-nav-apps">
          <a v-if="user" href="/home" :aria-current="current('/home')">Home</a>
          <a v-if="grants?.files !== false" href="/files" :aria-current="current('/files')">Files</a>
          <a v-if="grants?.nutrition !== false" href="/nutrition" :aria-current="current('/nutrition')">Nutrition</a>
          <a v-if="user && (grants?.weight === true || user.role === 'admin')" href="/weight" :aria-current="current('/weight')">Weight</a>
          <a v-if="user && grants?.boostcamp !== false" href="/training" :aria-current="(pathname.startsWith('/training/') ? 'page' : current('/training'))">Training</a>
        </div>
        <div ref="accountGroup" class="dacho-nav-account" @focusout="closeOnFocusOut">
          <span v-if="sessionPending" role="status" class="dacho-account-skeleton">
            <span class="skeleton-status">Checking session…</span>
            <span class="skeleton-block" aria-hidden="true"></span>
          </span>
          <template v-else-if="user">
            <button ref="accountButton" class="dacho-account-toggle" type="button"
              aria-label="Account menu" aria-controls="dacho-account-links" :aria-expanded="accountOpen"
              @click="accountOpen = !accountOpen">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none"
                stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
                <circle cx="12" cy="7.5" r="3.5" />
                <path d="M4.5 21v-1.6a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6V21" />
              </svg>
            </button>
            <div id="dacho-account-links" class="dacho-account-links"
              :class="{ 'dacho-account-links-open': accountOpen }">
              <a href="/account" :aria-current="current('/account')">Account</a>
              <a href="/pages" :aria-current="current('/pages')">Pages</a>
              <a v-if="user.role === 'admin'" href="/admin" :aria-current="current('/admin')">Admin</a>
              <SignOutButton />
            </div>
          </template>
          <a v-else href="/sign-in" :aria-current="current('/sign-in')">Sign in</a>
        </div>
      </nav>
    </div>
  </header>
</template>

<style>
.dacho-header {
  min-height: var(--site-header-height);
  border-bottom: 1px solid var(--line);
  background: var(--bg);
  color: var(--text);
  font: 500 0.9rem/1.35 ui-sans-serif, system-ui, sans-serif;
  position: relative;
  z-index: 10;
}
.dacho-header-inner {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: clamp(10px, 2.5vw, 24px);
  min-height: calc(var(--site-header-height) - 1px);
}
.dacho-header a,
.dacho-header button {
  color: var(--muted);
  font: inherit;
  text-decoration: none;
}
.dacho-header button {
  background: transparent;
  border: 0;
  cursor: pointer;
}
.dacho-header :is(a, button):hover,
.dacho-header a[aria-current="page"],
.dacho-header .dacho-brand { color: var(--text); }
.dacho-header :is(a, button):focus-visible {
  outline: 1px solid var(--text);
  outline-offset: 4px;
}
.dacho-brand {
  flex: none;
  white-space: nowrap;
}
.dacho-header-actions { display: flex; align-items: center; flex: none; gap: 4px; margin-inline-start: auto; }
.dacho-header .dacho-theme-toggle {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
  color: var(--text);
}
.dacho-header .dacho-theme-toggle:hover { background: var(--panel-hover); }
.dacho-nav,
.dacho-nav-apps,
.dacho-nav-account {
  display: flex;
  align-items: center;
  gap: 22px;
}
.dacho-account-skeleton { display: grid; align-items: center; min-height: 40px; width: 44px; }
.dacho-nav { position: relative; }
.dacho-nav-account {
  border-inline-start: 1px solid var(--control);
  padding-inline-start: 22px;
}
.dacho-nav a,
.dacho-nav .nav-sign-out {
  display: flex;
  align-items: center;
  min-height: 32px;
  white-space: nowrap;
  padding: 0;
}
.dacho-nav .nav-sign-out:disabled { opacity: 0.65; cursor: wait; }
.dacho-nav .nav-sign-out-error {
  position: absolute;
  inset-inline-end: 0;
  top: 100%;
  width: max-content;
  max-width: 100%;
  color: var(--danger);
  background: var(--panel);
  border: 1px solid var(--line);
  padding: 8px 12px;
}
.dacho-menu-toggle { display: none; }
.dacho-menu-icon { display: grid; gap: 4px; }
.dacho-menu-icon span { height: 2px; width: 20px; background: currentColor; }

.dacho-account-toggle { display: none; }

@media (min-width: 740px) {
  .dacho-nav-account { position: relative; }
  .dacho-header .dacho-account-toggle {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border-radius: 50%;
    color: var(--text);
  }
  .dacho-header .dacho-account-toggle:is(:hover, [aria-expanded="true"]) { background: var(--panel); }
  .dacho-account-links {
    display: none;
    position: absolute;
    inset-inline-end: 0;
    top: calc(100% + 8px);
    width: 11rem;
    padding: 4px;
    border: 1px solid var(--control);
    border-radius: 8px;
    background: var(--panel);
  }
  .dacho-account-links-open { display: grid; }
  .dacho-nav .dacho-account-links :is(a, .nav-sign-out) {
    min-height: 40px;
    padding: 0 10px;
    border-radius: 4px;
    text-align: start;
  }
  .dacho-account-links :is(a, button):hover { background: var(--line); }
  .dacho-account-links :is(a, button):focus-visible { outline-offset: -2px; }
  .dacho-nav .dacho-account-links .nav-sign-out-error {
    position: static;
    width: auto;
    border: 0;
    padding: 5px 10px 8px;
  }
}

@media (max-width: 739px) {
  .dacho-header .dacho-menu-toggle {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--text);
  }
  .dacho-nav {
    display: none;
    position: absolute;
    inset-inline-end: 0;
    top: calc(100% + 1px);
    width: min(19rem, 100%);
    max-height: calc(100dvh - var(--site-header-height) - 8px);
    overflow: auto;
    background: var(--panel);
    border: 1px solid var(--control);
    padding: 8px 16px;
  }
  .dacho-nav-open,
  .dacho-nav-apps,
  .dacho-nav-account {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0;
  }
  .dacho-nav-account {
    border-inline-start: 0;
    border-top: 1px solid var(--line);
    padding: 6px 0 0;
    margin-top: 6px;
  }
  .dacho-nav a,
  .dacho-nav .nav-sign-out {
    min-height: 44px;
    padding: 0 4px;
  }
  .dacho-nav .nav-sign-out-error {
    position: static;
    width: auto;
  }
}
</style>
