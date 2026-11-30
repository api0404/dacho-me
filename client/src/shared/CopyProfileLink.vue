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
    resetCopy = setTimeout(() => { copied.value = false; }, 1800);
  } catch {
    fallback.value = true;
    await nextTick();
    field.value?.focus();
    field.value?.select();
  }
}
</script>

<template>
  <span class="profile-copy" :class="{ 'profile-copy-text': !iconOnly }">
    <button :class="iconOnly ? 'copy-icon' : 'copy-text'" type="button" aria-label="Copy link"
      :title="copied ? 'Link copied' : 'Copy link'" @click="copy">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path v-if="copied" d="m5 12 4 4L19 6" />
        <template v-else>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2" />
        </template>
      </svg>
      <span v-if="!iconOnly" aria-hidden="true">{{ copied ? 'Copied' : 'Copy link' }}</span>
    </button>
    <span class="copy-sr-only" role="status">{{ copied ? 'Link copied.' : '' }}</span>
    <input v-if="fallback" ref="field" :value="url" readonly aria-label="Profile URL">
  </span>
</template>

<style scoped>
.profile-copy { display: inline-flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.profile-copy input { max-width: min(20rem, 100%); }
.profile-copy-text { flex-direction: column; max-width: 100%; }
.profile-copy-text input {
  width: 16rem;
  padding: 8px 12px;
  border: 1px solid var(--control);
  border-radius: var(--control-radius);
  background: var(--panel);
  color: var(--text);
  font: inherit;
  text-align: center;
}
.copy-text {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-block-size: 44px;
  min-inline-size: 7.25rem;
  padding: 6px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--text);
  font: 500 .875rem/1.25 system-ui, sans-serif;
  cursor: pointer;
}
.copy-text svg { color: var(--muted); }
.copy-text:hover { background: var(--panel-hover); border-color: var(--control); }
.profile-copy-text :is(button, input):focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 3px; }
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

