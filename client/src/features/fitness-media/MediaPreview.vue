<script setup lang="ts">
import { ref, watch } from "vue";
import { itemTitle, type Item } from "./model";

const props = defineProps<{ item: Item; full?: boolean }>();
const failed = ref(false);
watch(
  () => props.item.id,
  () => {
    failed.value = false;
  },
);
</script>

<template>
  <div class="fitness-preview">
    <span v-if="item.status !== 'ready'" class="muted">Processing media…</span>
    <template v-else-if="failed">
      <span class="muted">Preview unavailable</span>
      <a v-if="full" :href="item.downloadUrl">Download file</a>
    </template>
    <img
      v-else-if="item.mime.startsWith('image/')"
      :src="item.mediaUrl"
      :alt="itemTitle(item)"
      :loading="full ? 'eager' : 'lazy'"
      @error="failed = true"
    />
    <template v-else-if="item.mime.startsWith('video/')">
      <video
        v-if="full"
        :key="item.id"
        :src="item.mediaUrl"
        :poster="item.posterUrl ?? undefined"
        :aria-label="itemTitle(item)"
        controls
        playsinline
        preload="metadata"
        @error="failed = true"
      />
      <img
        v-else-if="item.posterUrl"
        :src="item.posterUrl"
        alt=""
        loading="lazy"
        @error="failed = true"
      />
      <span v-else class="muted">Video</span>
    </template>
    <span v-else class="muted">PDF</span>
  </div>
</template>
