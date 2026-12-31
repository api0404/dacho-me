<script setup lang="ts">
import { formatDateTime } from "../../shared/format";
import { computed, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import type { FileRecord } from "../../shared/types";
import { send, useLibrary } from "./library-store";
import { fileKind, formatBytes } from "./presentation";

const props = defineProps<{ file: FileRecord; selecting: boolean }>();
const selected = defineModel<boolean>("selected", { required: true });
const menuOpen = defineModel<boolean>("menuOpen", { required: true });
const { store, copy, showQr, change } = useLibrary();
const summary = ref<HTMLElement>();
const preview = computed(() =>
  props.file.previewable && props.file.mime.startsWith("image/")
    ? props.file.mediaUrl
    : props.file.posterUrl,
);
const details = computed(() =>
  [
    fileKind(props.file).toUpperCase(),
    formatBytes(props.file.size),
    props.file.visibility,
    props.file.expiresAt
      ? "expires " + formatDateTime(props.file.expiresAt)
      : "",
  ]
    .filter(Boolean)
    .join(" · "),
);
function closeMenu() {
  menuOpen.value = false;
  summary.value?.focus();
}
function copyLink() {
  closeMenu();
  void copy(props.file.url);
}
function openQr() {
  closeMenu();
  showQr("file", props.file);
}
async function remove() {
  closeMenu();
  if (!confirm(`Delete ${props.file.name}? This cannot be undone.`)) return;
  await change(async () => {
    await send(`/files/${props.file.id}`, "DELETE");
    await store.reload();
  });
}
</script>

<template>
  <article class="file-row" :class="{ selectable: selecting, selected }">
    <input
      v-if="selecting"
      v-model="selected"
      class="file-checkbox"
      type="checkbox"
      :aria-label="'Select ' + file.name"
    />
    <a class="file-primary" :href="file.viewUrl" target="_blank" rel="noopener">
      <span class="file-preview" aria-hidden="true"
        ><img v-if="preview" loading="lazy" :src="preview" alt="" /><AppIcon
          v-else
          name="file"
      /></span>
      <span class="file-text"
        ><span class="file-name" :title="file.name">{{ file.name }}</span>
        <span class="file-meta">{{ details }}</span>
      </span>
    </a>
    <details
      class="file-menu"
      :open="menuOpen"
      @keydown.esc="menuOpen && closeMenu()"
    >
      <summary
        ref="summary"
        :aria-label="'Actions for ' + file.name"
        @click.prevent="menuOpen = !menuOpen"
      >
        <AppIcon name="more" :size="20" />
      </summary>
      <div class="file-menu-actions">
        <button @click="copyLink">Copy link</button>
        <button @click="openQr">QR code</button>
        <a
          :href="file.downloadUrl"
          target="_blank"
          rel="noopener"
          @click="closeMenu"
          >Download</a
        >
        <button class="danger" @click="remove">Delete</button>
      </div>
    </details>
  </article>
</template>
