<script setup lang="ts">
import { onMounted, onUnmounted, onActivated, onDeactivated, ref, watch } from "vue";
import { exportActions } from "./mobile/pageActions";
import { apiJson } from "./api";

const props = defineProps<{
  scope: "account" | "nutrition" | "weight" | "body" | "training" | "activity";
  label?: string;
  inMenu?: boolean;
}>();
const actionKey = Symbol("export");
const advertise = () => { if (!props.inMenu) exportActions.set(actionKey, props.scope); };
const remove = () => exportActions.delete(actionKey);
onMounted(advertise); onActivated(advertise); onDeactivated(remove); onUnmounted(remove);
watch(() => props.scope, advertise);
const busy = ref(false);
const error = ref("");

async function download() {
  if (busy.value) return;
  const scope = props.scope;
  busy.value = true;
  error.value = "";
  try {
    const data = await apiJson<{ exportedAt: string }>("/account/export/" + scope);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "dacho-" + scope + "-" + data.exportedAt.slice(0, 10) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not export your data.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="json-export" :class="{ 'json-export-menu': inMenu }">
    <button type="button" :class="{ 'app-menu-link': inMenu }" :disabled="busy" @click="download">
      {{ busy ? "Preparing JSON…" : label || "Export JSON" }}
    </button>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>


<style scoped>
.json-export-menu { min-width: 0; }
.json-export-menu button { display: block; width: 100%; min-height: 44px; padding: 12px 4px; appearance: none; border: 0; border-radius: 0; background: transparent; color: var(--text); text-align: left; font: inherit; cursor: pointer; }
.json-export-menu button:active { background: var(--panel-hover); }
.json-export-menu button:disabled { opacity: .5; cursor: wait; }
.json-export-menu p { margin: 4px 0; color: var(--danger); font-size: .85rem; }
</style>
