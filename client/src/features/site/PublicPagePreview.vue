<script setup lang="ts">
defineProps<{ open: boolean; previewHtml: string; busy: boolean }>();
const emit = defineEmits<{ refresh: []; close: [] }>();
const device = defineModel<"desktop" | "mobile">("device", { required: true });

function preventPreviewNavigation(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest("a"))
    event.preventDefault();
}
</script>

<template>
  <div v-if="open" class="page-preview-editor">
    <div class="pages-row-actions">
      <button type="button" :disabled="busy" @click="emit('refresh')">
        {{ previewHtml ? "Refresh preview" : "Preview page" }}
      </button>
      <button v-if="previewHtml" type="button" @click="emit('close')">
        Close preview
      </button>
      <select v-if="previewHtml" v-model="device" aria-label="Preview device">
        <option value="desktop">Desktop</option>
        <option value="mobile">Mobile</option>
      </select>
    </div>
    <div
      v-if="previewHtml"
      class="page-preview-frame"
      data-app-navigation="ignore"
      :class="{ 'page-preview-mobile': device === 'mobile' }"
      v-html="previewHtml"
      @click="preventPreviewNavigation"
    />
  </div>
</template>

<style scoped>
.pages-row-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.page-preview-editor {
  grid-column: 1 / -1;
  min-width: 0;
  display: grid;
  gap: 12px;
  margin-bottom: 16px;
}
.page-preview-frame {
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: auto;
  max-height: 850px;
  container-type: inline-size;
}
.page-preview-mobile {
  width: min(390px, 100%);
  margin: auto;
}
</style>
