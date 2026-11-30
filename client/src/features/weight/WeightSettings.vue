<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import type { WeightSettings } from "./model";

const props = defineProps<{ account?: boolean }>();
const emit = defineEmits<{ changed: [settings: WeightSettings] }>();
const settings = ref<WeightSettings>();
const source = ref("");
const busy = ref(false);
const message = ref("");
const error = ref("");

async function load(save = false) {
  error.value = "";
  message.value = "";
  busy.value = true;
  try {
    const value = await apiJson<WeightSettings>("/weight/settings", save
      ? { method: "PUT", body: JSON.stringify({ source: source.value }) } : undefined);
    settings.value = value;
    source.value = value.source ?? "";
    if (save) {
      message.value = "Weight data source verified and saved.";
      emit("changed", value);
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not load weight settings.";
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  await load();
  if (props.account && location.hash === "#weight-settings") {
    await nextTick();
    document.getElementById("weight-settings")?.scrollIntoView();
  }
});
</script>

<template>
  <section id="weight-settings" class="dashboard-panel dashboard-inset">
    <h2>Weight integration</h2>
    <LoadingSkeleton v-if="!settings && !error" layout="form" :count="1" label="Loading weight settings…" />
    <p v-if="settings?.connected">Uses your saved Notion integration.</p>
    <p v-if="settings && !settings.source"><a href="/account#notion-connection">Create your Weight table in Notion setup</a> or connect an existing table below.</p>
    <form v-if="settings" @submit.prevent="load(true)">
      <label>Weight data source ID
        <input v-model.trim="source" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="36" required>
      </label>
      <button type="submit" :disabled="busy || !settings.connected">Validate and save</button>
    </form>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
