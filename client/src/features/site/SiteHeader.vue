<script setup lang="ts">
import AccountButton from "../../shared/mobile/AccountButton.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { computed, onMounted, ref, watch } from "vue";
import {
  publicSite,
  appSite,
  appOrigin,
  publicOrigin,
} from "../../shared/hosts";
import { sectionFor, switchTab, tabHref } from "../../shared/navigation";
import {
  appUser as user,
  appGrants as grants,
  loadAccess,
} from "../../shared/mobile/access";
import { openPalette } from "../palette/control";
import { lightMode, toggleLightMode } from "../../shared/theme";
const props = defineProps<{ pathname: string }>();
const publicFacing = computed(
  () =>
    publicSite ||
    (appSite &&
      /^\/(?:sign-in|sign-up|forgot-password|reset-password|verify-email)\/?$/.test(
        props.pathname,
      )),
);
const searchKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";
const open = ref(false);
const menuButton = ref<HTMLButtonElement>();
function closeMenu() {
  open.value = false;
  menuButton.value?.focus();
}
watch(
  () => props.pathname,
  () => {
    open.value = false;
  },
);
onMounted(() => {
  if (!publicFacing.value) void loadAccess().catch(() => {});
});
</script>

<template>
  <header class="dacho-header" @keydown.esc="closeMenu">
    <div class="dacho-header-inner site-frame">
      <AccountButton v-if="!publicFacing && user" />
      <a
        v-else
        class="dacho-brand"
        :href="publicFacing ? publicOrigin + '/' : appSite ? '/home' : '/'"
        :aria-current="pathname === '/' ? 'page' : undefined"
        >{{ publicFacing ? "dacho.me" : "Nikolas Dacho" }}</a
      >
      <div class="dacho-header-actions">
        <a
          v-if="publicFacing"
          :href="appSite ? publicOrigin + '/' : appOrigin + '/'"
          class="app-header-action"
          >{{ appSite ? "Website" : "Open app" }}</a
        >
        <button
          v-if="publicFacing"
          class="dacho-theme-toggle"
          type="button"
          aria-label="Light mode"
          :aria-pressed="lightMode"
          :title="lightMode ? 'Switch to dark mode' : 'Switch to light mode'"
          @click="toggleLightMode"
        >
          <AppIcon :name="lightMode ? 'moon' : 'sun'" :size="21" />
        </button>
        <button
          v-if="!publicFacing"
          ref="menuButton"
          class="dacho-menu-toggle"
          type="button"
          aria-label="Menu"
          aria-controls="dacho-main-nav"
          :aria-expanded="open"
          @click="open = !open"
        >
          <AppIcon :name="open ? 'close' : 'menu'" />
        </button>
      </div>
      <nav
        v-if="!publicFacing"
        id="dacho-main-nav"
        class="dacho-nav"
        :class="{ 'dacho-nav-open': open }"
        aria-label="Main navigation"
      >
        <div class="dacho-nav-apps">
          <a
            v-if="user"
            data-app-tab
            :href="tabHref('/home')"
            :aria-current="sectionFor(pathname) === 'home' ? 'page' : undefined"
            @click.prevent="switchTab('/home')"
            >Home</a
          >
          <a
            v-if="user && (user.role === 'admin' || grants?.nutrition)"
            data-app-tab
            :href="tabHref('/nutrition')"
            :aria-current="
              sectionFor(pathname) === 'nutrition' ? 'page' : undefined
            "
            @click.prevent="switchTab('/nutrition')"
            >Nutrition</a
          >
          <a
            v-if="user && (user.role === 'admin' || grants?.weight)"
            data-app-tab
            :href="tabHref('/weight')"
            :aria-current="
              sectionFor(pathname) === 'weight' ? 'page' : undefined
            "
            @click.prevent="switchTab('/weight')"
            >Body</a
          >
          <a
            v-if="user && (user.role === 'admin' || grants?.boostcamp)"
            data-app-tab
            :href="tabHref('/training')"
            :aria-current="
              sectionFor(pathname) === 'boostcamp' ? 'page' : undefined
            "
            @click.prevent="switchTab('/training')"
            >Activity</a
          >
          <a
            v-if="user"
            data-app-tab
            :href="tabHref('/goals')"
            :aria-current="
              sectionFor(pathname) === 'goals' ? 'page' : undefined
            "
            @click.prevent="switchTab('/goals')"
            >Goals</a
          >
          <a v-else href="/sign-in">Sign in</a>
        </div>
        <button
          v-if="user"
          class="palette-trigger"
          type="button"
          aria-label="Search"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
          @click="openPalette"
        >
          <AppIcon name="search" :size="18" /><kbd>{{ searchKeys }}</kbd>
        </button>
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
  font:
    500 0.9rem/1.35 ui-sans-serif,
    system-ui,
    sans-serif;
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
.dacho-header .dacho-brand {
  color: var(--text);
}
.dacho-header .dacho-nav a[aria-current="page"] {
  color: var(--accent);
}
.dacho-header :is(a, button):focus-visible {
  outline: 1px solid var(--focus-ring);
  outline-offset: 4px;
}
.dacho-brand {
  flex: none;
  white-space: nowrap;
}
.dacho-header-actions {
  display: flex;
  align-items: center;
  flex: none;
  gap: 4px;
  margin-inline-start: auto;
}
.dacho-header .dacho-theme-toggle {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
  color: var(--text);
}
.dacho-header .dacho-theme-toggle:hover {
  background: var(--panel-hover);
}
.dacho-nav,
.dacho-nav-apps,
.dacho-nav-account {
  display: flex;
  align-items: center;
  gap: 22px;
}
.dacho-account-skeleton {
  display: grid;
  align-items: center;
  min-height: 40px;
  width: 44px;
}
.dacho-nav {
  position: relative;
}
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
.dacho-nav .nav-sign-out:disabled {
  opacity: 0.65;
  cursor: wait;
}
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
.dacho-menu-toggle {
  display: none;
}

.dacho-account-toggle {
  display: none;
}

@media (min-width: 740px) {
  .dacho-nav-account {
    position: relative;
  }
  .dacho-header .dacho-account-toggle {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border-radius: 50%;
    color: var(--text);
  }
  .dacho-header .dacho-account-toggle:is(:hover, [aria-expanded="true"]) {
    background: var(--panel);
  }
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
  .dacho-account-links-open {
    display: grid;
  }
  .dacho-nav .dacho-account-links :is(a, .nav-sign-out) {
    min-height: 40px;
    padding: 0 10px;
    border-radius: 4px;
    text-align: start;
  }
  .dacho-account-links :is(a, button):hover {
    background: var(--line);
  }
  .dacho-account-links :is(a, button):focus-visible {
    outline-offset: -2px;
  }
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
