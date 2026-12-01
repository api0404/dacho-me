<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";

interface Settings { source: string | null; connected: boolean }
const settings = ref<Settings>();
const source = ref("");
const busy = ref(false);
const error = ref("");
const message = ref("");

async function save(next?: string | null) {
  if (next === null && !confirm("Disconnect the body measurements table? Existing measurements will stay in Notion.")) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    settings.value = await apiJson<Settings>("/weight/body/settings", next === undefined
      ? undefined : { method: "PUT", body: JSON.stringify({ source: next }) });
    source.value = settings.value.source ?? "";
    if (next !== undefined) message.value = next ? "Body measurements table connected." : "Body measurements table disconnected.";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not load body measurements settings.";
  } finally { busy.value = false; }
}
onMounted(() => { void save(); });
</script>

<template>
  <section class="dashboard-panel dashboard-inset">
    <h2>Body measurements integration</h2>
    <LoadingSkeleton v-if="!settings && !error" layout="form" :count="1" label="Loading body measurements settings…" />
    <p v-if="settings && !settings.source"><a href="/account#notion-connection">Create your Body Measurements table in Notion setup</a> or connect an existing table below.</p>
    <p>Share your Body Measurements table with your existing Notion integration and enter its data source ID.</p>
    <form v-if="settings" @submit.prevent="save(source)">
      <label>Body measurements data source ID<input v-model.trim="source" autocomplete="off" spellcheck="false" maxlength="36" required></label>
      <div class="actions">
        <button class="weight-primary" :disabled="busy || !settings.connected">Connect table</button>
        <button v-if="settings.source" type="button" :disabled="busy" @click="save(null)">Disconnect</button>
      </div>
    </form>
    <InlineNotice v-if="message">{{ message }}</InlineNotice>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  </section>
</template>
