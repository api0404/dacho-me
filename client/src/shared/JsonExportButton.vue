<script setup lang="ts">
import { ref } from "vue";
import { apiJson } from "./api";

const props = defineProps<{
  scope: "account" | "nutrition" | "weight" | "body" | "training" | "activity";
  label?: string;
}>();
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
  <div class="json-export">
    <button type="button" :disabled="busy" @click="download">
      {{ busy ? "Preparing JSON…" : label || "Export JSON" }}
    </button>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>

