<script setup lang="ts">
import { appUser, appGrants } from "./access";
import SignOutButton from "../../features/account/SignOutButton.vue";
</script>
<template>
  <div class="app-account-menu">
    <a href="/more?settings=profile">Account</a>
    <a href="/more?settings=all">Settings</a>
    <a href="/more?settings=integrations">Integrations</a>
    <a v-if="appUser?.role === 'admin' || appGrants?.files === true" href="/files">Files</a>
    <a v-if="appUser?.role === 'admin' || appGrants?.places === true" href="/places">Places</a>
    <a href="/pages">Pages</a>
    <a v-if="appUser?.role === 'admin'" href="/admin">Admin</a>
    <SignOutButton />
  </div>
</template>
