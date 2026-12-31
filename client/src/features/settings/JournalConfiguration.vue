<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import JournalSettings from "../journal/JournalSettings.vue";
import type { Metric, Rule, Default } from "../journal/model";
const data = ref<{ metrics: Metric[]; defaults: Default[]; rules: Rule[] }>(),
  error = ref("");
async function load() {
  error.value = "";
  try {
    const [metrics, rules] = await Promise.all([
      apiJson<{ metrics: Metric[]; defaults: Default[] }>("/journal/metrics", {
        cache: "no-store",
      }),
      apiJson<{ rules: Rule[] }>("/journal/rules", { cache: "no-store" }),
    ]);
    data.value = { ...metrics, ...rules };
  } catch (cause) {
    error.value = errorMessage(cause, "Could not load Journal settings.");
  }
}
onMounted(load);
</script>
<template>
  <InlineNotice v-if="error" tone="error"
    >{{ error }}
    <button type="button" @click="load">Retry</button></InlineNotice
  >
  <LoadingSkeleton v-if="!data && !error" label="Loading Journal settings…" />
  <JournalSettings
    v-if="data"
    :metrics="data.metrics"
    :defaults="data.defaults"
    :rules="data.rules"
    @changed="load"
  />
</template>
