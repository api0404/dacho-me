<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import { onMounted, ref } from "vue";
import { browserSession } from "../../shared/browserSession";
import { signInUrl } from "../../shared/session";
import PublicPagesEditor from "./PublicPagesEditor.vue";

const name = ref<string>();
const error = ref("");
onMounted(async () => {
  document.title = "Pages · dacho.me";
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
    <PageHeader title="Pages" subtitle="Create and manage your public pages." />
    <div class="page-body dashboard-stack">
      <PublicPagesEditor v-if="name !== undefined" :name="name" />
      <InlineNotice v-else-if="error" tone="error">{{ error }}</InlineNotice>
      <LoadingSkeleton v-else label="Loading pages…" />
    </div>
  </main>
</template>

