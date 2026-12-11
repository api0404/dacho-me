<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
const expanded = ref(false),
  dialog = ref<HTMLDialogElement>(),
  opener = ref<HTMLButtonElement>();
let overflow = "";
function expand() {
  if (!dialog.value || expanded.value) return;
  overflow = document.body.style.overflow;
  dialog.value.showModal();
  document.body.style.overflow = "hidden";
  expanded.value = true;
  void nextTick(() =>
    dialog.value
      ?.querySelector<HTMLButtonElement>(".places-map-close")
      ?.focus({ preventScroll: true }),
  );
}
function close() {
  if (!expanded.value) return;
  expanded.value = false;
  dialog.value?.close();
  document.body.style.overflow = overflow;
  void nextTick(() => opener.value?.focus({ preventScroll: true }));
}
defineExpose({ close });
onBeforeUnmount(() => {
  if (expanded.value) {
    dialog.value?.close();
    document.body.style.overflow = overflow;
  }
});
</script>
<template>
  <div class="places-map-frame-host">
    <dialog
      ref="dialog"
      class="places-map-dialog"
      aria-label="Expanded map"
      @cancel.prevent="close"
    ></dialog>
    <Teleport :to="dialog ?? 'body'" :disabled="!expanded">
      <div
        class="places-map-frame"
        :class="{ 'places-map-expanded': expanded }"
      >
        <slot />
        <button
          v-if="!expanded"
          ref="opener"
          type="button"
          class="places-map-expand"
          aria-label="Expand map"
          @click="expand"
        >
          <AppIcon name="external" :size="18" />
        </button>
        <button
          v-else
          type="button"
          class="places-map-expand places-map-close"
          aria-label="Close expanded map"
          @click="close"
        >
          <AppIcon name="close" :size="20" />
        </button>
      </div>
    </Teleport>
  </div>
</template>
