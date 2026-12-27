<script setup lang="ts">
import { computed, watch } from "vue";
import type { CollectionRecord, FileRecord } from "../../shared/types";
import { useLibrary } from "./library-store";
import { markupFor } from "./presentation";

const props = defineProps<{
  result: { files: FileRecord[] } | { bundle: CollectionRecord };
}>();
const { copy, showQr } = useLibrary();
const bundle = computed(() =>
  "bundle" in props.result ? props.result.bundle : undefined,
);
const files = computed(() =>
  "files" in props.result ? props.result.files : [],
);
const first = computed(() => files.value[0]);
const urls = computed(
  () => bundle.value?.url ?? files.value.map((file) => file.url).join("\n"),
);
const openTab = (url: string) => open(url, "_blank", "noopener");
// The browser can refuse to copy without a click; the links stay visible.
watch(
  () => props.result,
  () => void copy(urls.value, () => {}),
  { immediate: true },
);
</script>

<template>
  <div v-if="bundle" id="result" class="result">
    <h2>{{ bundle.name }}</h2>
    <p>{{ bundle.files.length }} files in one shareable collection</p>
    <a class="result-url" :href="bundle.url" target="_blank" rel="noopener">{{
      bundle.url
    }}</a>
    <div class="toolbar">
      <button @click="copy(bundle.url)">Copy collection URL</button
      ><button @click="showQr('collection', bundle)">QR</button
      ><button @click="openTab(bundle.url)">Open collection</button
      ><a :href="bundle.downloadUrl">Download ZIP</a>
    </div>
  </div>
  <div v-else-if="first" id="result" class="result">
    <template v-if="first.previewable">
      <video
        v-if="first.mime.startsWith('video/')"
        class="result-media"
        controls
        playsinline
        :poster="first.posterUrl || ''"
        :src="first.mediaUrl"
      ></video>
      <img v-else class="result-media" :src="first.mediaUrl" alt="" />
    </template>
    <div v-for="file in files" :key="file.id" class="result-link-row">
      <a class="result-url" :href="file.url" target="_blank" rel="noopener"
        >{{ file.name }} - {{ file.url }}</a
      ><button @click="showQr('file', file)">QR</button>
    </div>
    <div class="toolbar">
      <button @click="copy(urls)">
        Copy {{ files.length === 1 ? "URL" : "all URLs" }}</button
      ><button @click="copy(markupFor(files, 'markdown'))">Markdown</button
      ><button @click="copy(markupFor(files, 'html'))">HTML</button
      ><button @click="copy(markupFor(files, 'bbcode'))">BBCode</button
      ><button @click="openTab(first.url)">Open first</button
      ><button @click="openTab(first.viewUrl)">View details</button>
    </div>
  </div>
</template>
