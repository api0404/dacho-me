<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PlacesSettings from "../places/PlacesSettings.vue";
import PlacesZones from "../places/PlacesZones.vue";
import type { Config } from "../places/model";
import "../../shared/tracker-layout.css";
import "../places/places.css";
defineProps<{ section: "devices" | "preferences" | "privacy" }>();
const config = ref<Config>(),
  error = ref("");
async function load() {
  error.value = "";
  try {
    config.value = await apiJson<Config>("/places/config", {
      cache: "no-store",
    });
  } catch (cause) {
    error.value = errorMessage(cause, "Could not load Places configuration.");
  }
}
onMounted(load);
</script>
<template>
  <div class="places-page dashboard-stack places-content">
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="load">Retry</button></InlineNotice
    >
    <LoadingSkeleton v-if="!config && !error" label="Loading Places…" />
    <template v-if="config">
      <PlacesZones
        v-if="section === 'preferences'"
        :config="config"
        @refresh="load"
      />
      <PlacesSettings :section="section" :config="config" @refresh="load" />
    </template>
  </div>
</template>
