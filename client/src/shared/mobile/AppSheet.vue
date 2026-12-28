<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
const props = withDefaults(
  defineProps<{ open: boolean; title: string; closeText?: string }>(),
  { closeText: "Done" },
);
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let opener: HTMLElement | null = null;
let overflow = "";
let ownsHistory = false;
const key = crypto.randomUUID();
function dismiss() {
  if (ownsHistory && history.state?.dachoSheet === key) history.back();
  ownsHistory = false;
  emit("close");
}
defineExpose({ dismiss });
function onBack() {
  if (props.open && history.state?.dachoSheet !== key) {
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
      history.pushState(
        { ...history.state, dachoSheet: key },
        "",
        location.href,
      );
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
    @cancel.prevent="dismiss"
    @click="
      (event) => {
        if (event.target === dialog) dismiss();
      }
    "
  >
    <header class="app-sheet-heading">
      <h2>{{ title }}</h2>
      <button type="button" aria-label="Close" autofocus @click="dismiss">
        {{ closeText }}
      </button>
    </header>
    <div class="app-sheet-body"><slot /></div>
  </dialog>
</template>
