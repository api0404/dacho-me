<script setup lang="ts">
import AppIcon from "./mobile/AppIcon.vue";
import { nextTick, onBeforeUnmount, ref } from "vue";
const props = defineProps<{ url: string }>();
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
    resetCopy = setTimeout(() => {
      copied.value = false;
    }, 1800);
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
    <button
      class="copy-icon"
      type="button"
      aria-label="Copy link"
      :title="copied ? 'Link copied' : 'Copy link'"
      @click="copy"
    >
      <AppIcon :name="copied ? 'check' : 'copy'" :size="18" />
    </button>
    <span class="copy-sr-only" role="status">{{
      copied ? "Link copied." : ""
    }}</span>
    <input
      v-if="fallback"
      ref="field"
      :value="url"
      readonly
      aria-label="Profile URL"
    />
  </span>
</template>

<style scoped>
.profile-copy {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.profile-copy input {
  max-width: min(20rem, 100%);
}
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
