<script setup lang="ts">
import { ref } from "vue";
import { FileText, Image, Video } from "@lucide/vue";

defineProps<{ thumbnailUrl: string | null; mime: string }>();
const failedUrl = ref<string>();
</script>

<template>
  <span class="library-thumbnail" aria-hidden="true">
    <img
      v-if="thumbnailUrl && thumbnailUrl !== failedUrl"
      :src="thumbnailUrl"
      alt=""
      loading="lazy"
      decoding="async"
      @error="failedUrl = thumbnailUrl!"
    />
    <component
      v-else
      :is="
        mime.startsWith('video/')
          ? Video
          : mime.startsWith('image/')
            ? Image
            : FileText
      "
      :size="20"
      :stroke-width="1.6"
    />
  </span>
</template>

<style scoped>
.library-thumbnail {
  display: grid;
  place-items: center;
  inline-size: 56px;
  block-size: 56px;
  flex: none;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--muted);
}
img {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
}
</style>
