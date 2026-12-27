<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { useLibrary, type QrItem, type QrKind } from "./library-store";

const { copy } = useLibrary();
const dialog = ref<HTMLDialogElement>();
const target = ref<{ kind: QrKind; item: QrItem }>();
const source = computed(
  () => target.value && `/api/qr/${target.value.kind}/${target.value.item.id}`,
);
defineExpose({
  async open(kind: QrKind, item: QrItem) {
    target.value = { kind, item };
    await nextTick();
    dialog.value?.showModal();
  },
});
</script>

<template>
  <dialog
    id="qr-dialog"
    ref="dialog"
    class="site-dialog qr-dialog"
    aria-labelledby="qr-title"
    @click.self="dialog?.close()"
  >
    <div class="qr-head">
      <h2 id="qr-title">QR code</h2>
      <button id="qr-close" aria-label="Close" @click="dialog?.close()">
        <AppIcon name="close" />
      </button>
    </div>
    <template v-if="target">
      <img
        id="qr-image"
        class="qr-image"
        :src="source"
        :alt="'QR code for ' + target.item.name"
      /><strong id="qr-name">{{ target.item.name }}</strong
      ><a
        id="qr-url"
        class="result-url"
        :href="target.item.url"
        target="_blank"
        rel="noopener"
        >{{ target.item.url }}</a
      >
      <div class="toolbar">
        <button id="qr-copy" @click="copy(target.item.url)">Copy link</button
        ><a id="qr-download" :href="source + '?download=1'">Download PNG</a>
      </div>
    </template>
  </dialog>
</template>
