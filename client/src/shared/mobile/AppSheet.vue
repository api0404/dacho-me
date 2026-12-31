<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    closeText?: string;
    /** Asked before the person closes the sheet. False keeps it open. */
    mayClose?: () => boolean;
  }>(),
  { closeText: "Done", mayClose: undefined },
);
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let opener: HTMLElement | null = null;
let overflow = "";
let ownsHistory = false;
const key = crypto.randomUUID();
/** The person closes the sheet, which `mayClose` can refuse. */
function leave() {
  if (props.mayClose?.() !== false) dismiss();
}
function dismiss() {
  if (ownsHistory && history.state?.dachoSheet === key) history.back();
  ownsHistory = false;
  emit("close");
}
defineExpose({ dismiss, leave });
function holdHistory() {
  history.pushState({ ...history.state, dachoSheet: key }, "", location.href);
}
/** A browser closes a dialog on the second Escape, even if asked not to. */
function onClosed() {
  if (props.open && props.mayClose) dialog.value?.showModal();
}
function onBack() {
  if (props.open && history.state?.dachoSheet !== key) {
    if (props.mayClose?.() === false) {
      holdHistory();
      return;
    }
    ownsHistory = false;
    emit("close");
  }
}
watch(
  () => props.open,
  async (open) => {
    await nextTick();
    if (open !== props.open) return;
    if (open && !dialog.value?.open) {
      opener =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      overflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      holdHistory();
      ownsHistory = true;
      window.addEventListener("popstate", onBack);
      dialog.value?.showModal();
    } else if (!open && dialog.value?.open) {
      ownsHistory = false;
      dialog.value.close();
      document.body.style.overflow = overflow;
      window.removeEventListener("popstate", onBack);
      opener?.focus({ preventScroll: true });
    }
  },
  // A link such as "Add activity" can create the page with its sheet already open.
  { immediate: true },
);
onBeforeUnmount(() => {
  window.removeEventListener("popstate", onBack);
  if (dialog.value?.open) document.body.style.overflow = overflow;
});
</script>
<template>
  <dialog
    ref="dialog"
    class="site-dialog app-sheet"
    :aria-label="title"
    @cancel.prevent="leave"
    @close="onClosed"
    @click="
      (event) => {
        if (event.target === dialog) leave();
      }
    "
  >
    <header class="app-sheet-heading">
      <h2>{{ title }}</h2>
      <button type="button" aria-label="Close" autofocus @click="leave">
        {{ closeText }}
      </button>
    </header>
    <div class="app-sheet-body"><slot /></div>
  </dialog>
</template>
