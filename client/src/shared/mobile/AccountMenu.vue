<script setup lang="ts">
import { appearance, setAppearance } from "../theme";
import { appUser, appGrants } from "./access";
import SignOutButton from "../../features/account/SignOutButton.vue";
</script>
<template>
  <div class="app-account-menu">
    <a v-if="appUser?.role === 'admin' || appGrants?.files === true" href="/files">Files</a>
    <a href="/account#profile">Account settings</a>
    <a href="/pages">Pages</a>
    <a v-if="appUser?.role === 'admin'" href="/admin">Admin</a>
    <fieldset class="appearance-control"><legend>Appearance</legend><div class="app-segmented">
      <button v-for="option in (['system', 'light', 'dark'] as const)" :key="option" type="button" :aria-pressed="appearance === option" @click="setAppearance(option)">{{ option[0].toUpperCase() + option.slice(1) }}</button>
    </div></fieldset>
    <SignOutButton />
  </div>
</template>
