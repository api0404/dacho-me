<script setup lang="ts">
import WidgetCard from "../home/WidgetCard.vue";
import WidgetState from "../home/WidgetState.vue";
import WidgetMetric from "../home/WidgetMetric.vue";
import { onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { journalHref, type Prompt } from "./model";
const props = defineProps<{ home?: boolean }>();
const prompts = ref<Prompt[]>([]);
const error = ref("");
const busy = ref(false);
const failed = ref(false);
const loaded = ref(false);
async function load() {
  try {
    prompts.value = (
      await apiJson<{ prompts: Prompt[] }>("/journal/prompts", {
        cache: "no-store",
      })
    ).prompts;
    failed.value = false;
  } catch {
    failed.value = true;
    prompts.value = [];
  } finally { loaded.value = true; }
}
async function dismiss(id: string) {
  busy.value = true;
  error.value = "";
  try {
    await apiJson("/journal/prompts/resolve", {
      method: "POST",
      body: JSON.stringify({
        id,
        action: "dismiss",
        requestId: crypto.randomUUID(),
      }),
    });
    await load();
  } catch {
    error.value = "Could not dismiss this prompt.";
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  void load();
  window.addEventListener("dacho:data-changed", load);
  window.addEventListener("dacho:resume", load);
});
onUnmounted(() => {
  window.removeEventListener("dacho:data-changed", load);
  window.removeEventListener("dacho:resume", load);
});
</script>
<template>
  <WidgetCard v-if="prompts.length||props.home" tag="section" :title="props.home?'Daily check-in':'Journal'" :icon="props.home?'adherence':undefined" :href="props.home?journalHref():undefined" :surface="!!props.home" :class="props.home?'home-journal-prompts journal-prompts':'dashboard-panel dashboard-inset journal-prompts'">
    <template v-if="!props.home" #controls><a :href="journalHref()">View all</a></template>
    <WidgetState v-if="!loaded" title="Loading check-ins…" icon="loading"/>
    <WidgetState v-else-if="!prompts.length" :title="failed?'Check-ins unavailable':'All caught up'" :description="failed?'Could not refresh check-ins.':'No pending reflections.'" :icon="failed?'warning':'check'" :action="failed?'Retry':undefined" @action="load"/>
    <article v-for="p in prompts.slice(0, props.home ? 1 : 3)" :key="p.id">
      <div>
        <WidgetMetric v-if="props.home" :value="p.label" :context="p.reference.label" text-value/>
        <template v-else><strong>{{p.label}}</strong><p class="muted">{{p.reference.label}}</p></template>
        <p v-if="p.prompt">{{ p.prompt }}</p>
      </div>
      <div class="actions">
        <a
          v-if="p.reference.available"
          :href="journalHref(p.kind, p.target, p.subjectDay, p.id)"
          :class="props.home?'journal-checkin-primary':undefined">Reflect</a
        ><button type="button" :disabled="busy" @click="dismiss(p.id)">
          Dismiss
        </button>
      </div>
    </article>
    <p v-if="error" role="alert">{{ error }}</p>
  </WidgetCard>
</template>
<style scoped>
.journal-prompts {
  display: grid;
  gap: 0.6rem;
}
.journal-prompts header,
.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  flex-wrap: wrap;
}
.journal-prompts article {
  border-top: 1px solid var(--border, #8883);
  padding-top: 0.6rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  flex-wrap: wrap;
}
.journal-prompts p {
  margin: 0.25rem 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.home-journal-prompts article { display:flex; flex-direction:column; align-items:stretch; border:0; padding-top:0; }
.home-journal-prompts article > div:first-child > p { font-size:.85rem; line-height:1.45; }
.journal-checkin-primary { font-weight:550; color:var(--text); min-height:40px; display:inline-flex; align-items:center; }
</style>
