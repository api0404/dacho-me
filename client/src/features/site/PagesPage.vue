<script setup lang="ts">
import { onMounted, ref } from "vue";
import { browserSession } from "../../shared/browserSession";
import { signInUrl } from "../../shared/session";
import PublicPagesEditor from "./PublicPagesEditor.vue";

const name = ref<string>();
const error = ref("");
onMounted(async () => {
  document.title = "Pages · dacho.me";
  document.body.className = "app-surface";
  try {
    const session = await browserSession();
    if (!session?.user) {
      location.replace(signInUrl(true));
      return;
    }
    name.value = session.user.name;
  } catch {
    error.value = "Could not check your session. Reload to try again.";
  }
});
</script>

<template>
  <main class="account-page dashboard-page page-grid site-frame">
    <h1 class="page-title">Pages</h1>
    <p class="page-subhead">Create and manage your public pages.</p>
    <div class="page-body dashboard-stack">
      <PublicPagesEditor v-if="name !== undefined" :name="name" />
      <p v-else-if="error" role="alert">{{ error }}</p>
      <p v-else role="status">Loading pages…</p>
    </div>
  </main>
</template>

