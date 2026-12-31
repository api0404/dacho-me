<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";

import LibraryThumbnail from "./LibraryThumbnail.vue";
import type { LibraryChoice } from "./presentation";
const props = defineProps<{ endpoint: string }>();
const emit = defineEmits<{ select: [file: LibraryChoice] }>();
const search = ref("");
const items = ref<LibraryChoice[]>([]);
const offset = ref<number | null>(null);
const loading = ref(false);
const error = ref("");
let controller: AbortController | undefined;
async function load(more = false) {
  controller?.abort();
  const request = (controller = new AbortController());
  const path = new URL(props.endpoint, location.origin);
  const headers = {
    "X-Library-Filename": encodeURIComponent(search.value.trim()),
  };
  path.searchParams.set("offset", String(more ? offset.value : 0));
  loading.value = true;
  error.value = "";
  if (!more) items.value = [];
  try {
    const data = await apiJson<{
      items: LibraryChoice[];
      nextOffset: number | null;
    }>(path.pathname + path.search, { headers, signal: request.signal });
    if (request.signal.aborted) return;
    items.value = more ? [...items.value, ...data.items] : data.items;
    offset.value = data.nextOffset;
  } catch (cause) {
    if (!request.signal.aborted)
      error.value = errorMessage(cause, "Could not load Library files.");
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}
let searchTimer: ReturnType<typeof setTimeout>;
watch([search, () => props.endpoint], () => {
  clearTimeout(searchTimer);
  controller?.abort();
  items.value = [];
  loading.value = true;
  searchTimer = setTimeout(() => {
    void load();
  }, 180);
});
onMounted(() => {
  void load();
});
onUnmounted(() => {
  clearTimeout(searchTimer);
  controller?.abort();
});
</script>

<template>
  <div class="library-file-picker">
    <label
      >Search Library<input
        v-model="search"
        type="search"
        maxlength="100"
        placeholder="Filename"
    /></label>
    <ul v-if="items.length">
      <li v-for="file in items" :key="file.id">
        <button type="button" class="secondary" @click="emit('select', file)">
          <LibraryThumbnail
            :thumbnail-url="file.thumbnailUrl"
            :mime="file.mime"
          />
          <span
            >{{ file.name
            }}<small v-if="file.shared">Already shared</small></span
          >
        </button>
      </li>
    </ul>
    <LoadingSkeleton
      v-if="loading"
      layout="list"
      :count="2"
      label="Loading Library files…"
    />
    <InlineNotice v-else-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="load()">Retry</button></InlineNotice
    >
    <p v-else-if="!items.length" class="muted">
      No eligible files. Choose a supported, permanent file with location
      removal enabled.
    </p>
    <button
      v-if="offset !== null && !loading && items.length"
      type="button"
      @click="load(true)"
    >
      Show more files
    </button>
  </div>
</template>

<style scoped>
.library-file-picker {
  display: grid;
  gap: 8px;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 4px;
  max-height: 220px;
  overflow: auto;
}
li button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
}
li button > span:last-child {
  min-width: 0;
  overflow-wrap: anywhere;
}
small {
  display: block;
}
</style>
