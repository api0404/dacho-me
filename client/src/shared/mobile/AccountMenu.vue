<script setup lang="ts">
import { appUser, appGrants } from "./access";
import AppIcon from "./AppIcon.vue";
import SignOutButton from "../../features/account/SignOutButton.vue";
</script>
<template>
  <div class="app-account-menu">
    <div class="app-account-group" role="group" aria-label="Modules">
      <a
        v-if="
          appUser?.role === 'admin' ||
          appGrants?.nutrition ||
          appGrants?.boostcamp ||
          appGrants?.places ||
          appGrants?.digital_activity ||
          appGrants?.journal
        "
        href="/more?view=timeline"
        ><AppIcon name="timeline" :size="20" /><span>Timeline</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
      <a
        v-if="
          appUser?.role === 'admin' ||
          appGrants?.nutrition ||
          appGrants?.weight ||
          appGrants?.boostcamp ||
          appGrants?.places ||
          appGrants?.digital_activity ||
          appGrants?.journal
        "
        href="/more?view=analytics"
      >
        <AppIcon name="analytics" :size="20" /><span>Analytics</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron" />
      </a>
      <a
        v-if="appUser?.role === 'admin' || appGrants?.places === true"
        href="/places"
        ><AppIcon name="places" :size="20" /><span>Places</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
      <a
        v-if="appUser?.role === 'admin' || appGrants?.digital_activity === true"
        href="/more?view=digital-activity"
        ><AppIcon name="digitalActivity" :size="20" /><span
          >Digital Activity</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
      <a
        v-if="appUser?.role === 'admin' || appGrants?.journal === true"
        href="/more?view=journal"
        ><AppIcon name="journal" :size="20" /><span>Journal</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
      <a
        v-if="appUser?.role === 'admin' || appGrants?.files === true"
        href="/files"
        ><AppIcon name="files" :size="20" /><span>Files</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
      <a href="/pages"
        ><AppIcon name="pages" :size="20" /><span>Pages</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
    </div>
    <div class="app-account-group" role="group" aria-label="Configuration">
      <a href="/more?settings=all"
        ><AppIcon name="settings" :size="20" /><span>Settings</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
      <a href="/changelog"
        ><AppIcon name="file" :size="20" /><span>Changelog</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
    </div>
    <div
      v-if="appUser?.role === 'admin'"
      class="app-account-group"
      role="group"
      aria-label="Administration"
    >
      <a href="/admin"
        ><AppIcon name="admin" :size="20" /><span>Admin</span
        ><AppIcon name="right" :size="16" class="app-menu-chevron"
      /></a>
    </div>
    <div class="app-account-group" role="group" aria-label="Session">
      <SignOutButton
        ><template #icon><AppIcon name="logout" :size="20" /></template
      ></SignOutButton>
    </div>
  </div>
</template>
