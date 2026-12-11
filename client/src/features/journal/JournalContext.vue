<script setup lang="ts">
import { ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { journalHref, type Kind, type Entry } from "./model";
const props = defineProps<{
  kind: Kind;
  target: string;
  day?: string | null;
}>();
const items = ref<Entry[]>([]);
const failed = ref(false);
let serial = 0;
async function load() {
  const token = ++serial;
  items.value = [];
  failed.value = false;
  try {
    const p = new URLSearchParams({
      kind: props.kind,
      target: props.target,
      limit: "3",
    });
    const result = await apiJson<{ items: Entry[] }>("/journal/entries?" + p);
    if (token === serial) items.value = result.items;
  } catch {
    if (token === serial) failed.value = true;
  }
}
watch(() => [props.kind, props.target], load, { immediate: true });
</script>
<template>
  <section class="journal-context" aria-label="Linked journal entries">
    <div>
      <strong>Journal</strong>
      <a :href="journalHref(kind, target, day)">Reflect</a>
    </div>
    <p v-if="failed" class="muted">
      Could not load reflections.
      <button type="button" @click="load">Retry</button>
    </p>
    <p v-for="entry in items" :key="entry.id">
      <a :href="journalHref(kind, target, day) + '&entry=' + entry.id">{{
        entry.title || entry.body.slice(0, 100) || "Recorded ratings"
      }}</a>
    </p>
  </section>
</template>
<style scoped>
.journal-context {
  padding: 0.75rem 0;
  border-block-start: 1px solid var(--border, #8883);
  display: grid;
  gap: 0.35rem;
  min-width: 0;
}
.journal-context > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.journal-context p {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
