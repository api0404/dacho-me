<script setup lang="ts">
import { onMounted, ref } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import AccountMenu from "../../shared/mobile/AccountMenu.vue";
import { appUser, loadAccess } from "../../shared/mobile/access";
import { signInUrl } from "../../shared/session";
const error = ref("");
async function load() { try { await loadAccess(); if (!appUser.value) location.replace(signInUrl(true)); } catch { error.value = "Could not check your session. Reconnect and retry."; } }
onMounted(load);
</script>
<template><main class="account-page dashboard-page page-grid site-frame"><PageHeader title="More" /><div class="page-body dashboard-stack"><section class="dashboard-panel dashboard-inset" aria-label="Your tools"><p v-if="error" role="alert">{{ error }} <button type="button" @click="load">Retry</button></p><AccountMenu v-else /></section><p class="muted"><a href="/privacy">Privacy</a> · <a href="/support">Support</a></p></div></main></template>
