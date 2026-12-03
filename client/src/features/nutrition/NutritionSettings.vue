<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import type { Settings, Sources } from "./types";

const props = defineProps<{ account?: boolean }>();
const emit = defineEmits<{ changed: [settings: Settings] }>();
const status = ref<Settings>();
const busy = ref(false);
const feedback = ref("");
const error = ref("");
const inputs = ref({ catalog: "", entries: "", daily: "", goals: "" });
const fields = [
  { key: "catalog", label: "Food catalog data source ID" },
  { key: "entries", label: "Food entries data source ID" },
  { key: "daily", label: "Daily log data source ID" },
  { key: "goals", label: "Goals data source ID" },
] as const;

function set(source: Settings) {
  status.value = source;
  for (const { key } of fields) inputs.value[key] = source.sources?.[key as keyof Sources] ?? "";
}

async function load() {
  try { set(await apiJson<Settings>("/nutrition/settings")); }
  catch { error.value = "Could not load the saved connection settings."; }
}
onMounted(async () => {
  await load();
  if (props.account && location.hash === "#nutrition-settings") {
    await nextTick();
    document.getElementById("nutrition-settings")?.scrollIntoView();
  }
});

async function save() {
  error.value = "";
  feedback.value = "";
  busy.value = true;
  try {
    const settings = await apiJson<Settings>("/nutrition/settings", { method: "PUT", body: JSON.stringify(inputs.value) });
    set(settings);
    feedback.value = "Notion access and schema verified. Settings saved.";
    emit("changed", settings);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not save nutrition settings."; }
  finally { busy.value = false; }
}
async function check() {
  error.value = "";
  feedback.value = "";
  busy.value = true;
  try {
    await apiJson("/nutrition/check", { method: "POST" });
    feedback.value = "Your Notion integration can access the configured data sources.";
    if (status.value) emit("changed", status.value);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not verify the connection."; }
  finally { busy.value = false; }
}
async function repair() {
  error.value = "";
  feedback.value = "";
  busy.value = true;
  try {
    const { removed, unverified } = await apiJson<{ removed: number; unverified: number }>("/nutrition/repair", { method: "POST" });
    feedback.value = removed === 1 ? "Removed 1 stale link."
      : removed ? `Removed ${removed} stale links.` : "No confirmed stale links found.";
    if (unverified) feedback.value += ` Left ${unverified} unverified ${unverified === 1 ? "link" : "links"} intact.`;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not repair daily-log links."; }
  finally { busy.value = false; }
}
</script>

<template>
  <section id="nutrition-settings" class="dashboard-panel dashboard-inset">
    <h2>{{ account ? "Nutrition integration" : "Notion connection" }}</h2>
    <LoadingSkeleton v-if="!status && !error" layout="form" :count="4" label="Loading connection settings…" />
    <template v-if="status">
      <p v-if="status.connected">Using your saved Notion integration.</p>
      <p v-else>Connect Notion using the existing integration settings in <a href="/account#notion-connection">Account</a>.</p>
      <form @submit.prevent="save">
        <label v-for="{ key, label } in fields" :key="key">{{ label }}
          <input v-model.trim="inputs[key]" :required="key !== 'goals'" maxlength="36" autocomplete="off"
            autocapitalize="none" spellcheck="false" :placeholder="key === 'goals' ? 'Created when you save targets' : undefined">
        </label>
        <div class="actions">
          <button type="submit" :disabled="busy || !status.connected">Validate and save</button>
          <button v-if="status.sources && status.connected" type="button" :disabled="busy" @click="check">Check access</button>
          <button v-if="status.sources && status.connected" type="button" :disabled="busy" @click="repair">Repair daily-log links</button>
        </div>
      </form>
    </template>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <InlineNotice v-if="feedback">{{ feedback }}</InlineNotice>
  </section>
</template>

<style scoped>
#nutrition-settings form { max-width: none; }
</style>
