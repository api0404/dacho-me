<script setup lang="ts">
import { appUser, appGrants } from "./access";
import SignOutButton from "../../features/account/SignOutButton.vue";
</script>
<template>
  <div class="app-account-menu">
    <a v-if="appUser?.role === 'admin' || appGrants?.files === true" href="/files">Files</a>
    <a href="/pages">Pages</a>
    <a v-if="appUser?.role === 'admin'" href="/admin">Admin</a>
    <a href="/more?settings=all">Settings</a>
    <SignOutButton />
  </div>
</template>
