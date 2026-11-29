<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue";
const props = defineProps<{ url: string; iconOnly?: boolean }>();
const copied = ref(false);
const fallback = ref(false);
const field = ref<HTMLInputElement>();
let resetCopy: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(resetCopy));

async function copy() {
  clearTimeout(resetCopy);
  copied.value = false;
  try {
    await navigator.clipboard.writeText(props.url);
    fallback.value = false;
    copied.value = true;
    if (props.iconOnly) resetCopy = setTimeout(() => { copied.value = false; }, 1800);
  } catch {
    fallback.value = true;
    await nextTick();
    field.value?.focus();
    field.value?.select();
  }
}
</script>

<template>
  <span class="profile-copy">
    <button v-if="iconOnly" class="copy-icon" type="button" aria-label="Copy link"
      :title="copied ? 'Link copied' : 'Copy link'" @click="copy">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path v-if="copied" d="m5 12 4 4L19 6" />
        <template v-else>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2" />
        </template>
      </svg>
    </button>
    <button v-else type="button" @click="copy">Copy link</button>
    <span v-if="iconOnly" class="copy-sr-only" role="status">{{ copied ? 'Link copied.' : '' }}</span>
    <span v-else-if="copied" role="status">Link copied.</span>
    <input v-if="fallback" ref="field" :value="url" readonly aria-label="Profile URL">
  </span>
</template>

<style scoped>
.profile-copy { display: inline-flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.profile-copy input { max-width: min(20rem, 100%); }
.profile-copy span { font-size: .85rem; color: var(--muted); }
.profile-copy .copy-icon {
  display: inline-grid;
  place-items: center;
  width: var(--page-action-size, 40px);
  height: var(--page-action-size, 40px);
  min-height: var(--page-action-size, 40px);
  padding: 0;
}
.copy-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>

