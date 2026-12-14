<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { journalHref, type Prompt } from "./model";
const props = defineProps<{ home?: boolean }>();
const prompts = ref<Prompt[]>([]);
const error = ref("");
const busy = ref(false);
const failed = ref(false);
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
  }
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
  <section
    v-if="prompts.length || props.home"
    :class="props.home ? 'home-card home-journal-prompts journal-prompts' : 'dashboard-panel dashboard-inset journal-prompts'"
  >
    <header class="home-card-heading">
      <strong>{{ props.home ? "Daily check-in" : "Journal" }}</strong><a :href="journalHref()">View all</a>
    </header>
    <p v-if="!prompts.length" class="home-note">{{failed ? "Could not load check-ins." : "No pending check-ins."}}</p>
    <article v-for="p in prompts.slice(0, props.home ? 1 : 3)" :key="p.id">
      <div>
        <strong>{{ p.label }}</strong>
        <p class="muted">{{ p.reference.label }}</p>
        <p v-if="p.prompt">{{ p.prompt }}</p>
      </div>
      <div class="actions">
        <a
          v-if="p.reference.available"
          :href="journalHref(p.kind, p.target, p.subjectDay, p.id)"
          >Reflect</a
        ><button type="button" :disabled="busy" @click="dismiss(p.id)">
          Dismiss
        </button>
      </div>
    </article>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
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
</style>
