<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
const props = defineProps<{ modelValue: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: string]; save: [] }>();
const editor = ref<HTMLTextAreaElement>();
const gutter = ref<HTMLDivElement>();
const lineCount = computed(() => props.modelValue.split("\n").length);
function syncScroll() {
  if (editor.value && gutter.value)
    gutter.value.scrollTop = editor.value.scrollTop;
}
function onKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    emit("save");
    return;
  }
  const field = editor.value;
  if (!field || props.disabled || event.key !== "Tab" || event.shiftKey) return;
  // Escape moves focus out of the editor; Shift+Tab retains native navigation.
  event.preventDefault();
  const start = field.selectionStart;
  const end = field.selectionEnd;
  emit(
    "update:modelValue",
    props.modelValue.slice(0, start) + "  " + props.modelValue.slice(end),
  );
  void nextTick(() => field.setSelectionRange(start + 2, start + 2));
}
function escapeEditor(event: KeyboardEvent) {
  if (event.key === "Escape") editor.value?.blur();
}
</script>
<template>
  <div class="code-editor">
    <div ref="gutter" class="code-gutter" aria-hidden="true">
      <div v-for="line in lineCount" :key="line">{{ line }}</div>
    </div>
    <textarea
      ref="editor"
      id="widget-source"
      :value="modelValue"
      :disabled="disabled"
      spellcheck="false"
      autocapitalize="off"
      autocomplete="off"
      autocorrect="off"
      wrap="off"
      aria-label="Widget JavaScript source"
      aria-describedby="widget-editor-help"
      @input="
        emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)
      "
      @scroll="syncScroll"
      @keydown="onKey"
      @keydown.esc="escapeEditor"
    />
  </div>
  <small id="widget-editor-help" class="muted"
    >JavaScript · Tab indents · Shift+Tab or Esc leaves the editor · Ctrl/⌘+S
    saves a draft</small
  >
</template>
<style scoped>
.code-editor {
  display: grid;
  grid-template-columns: 2.6rem minmax(0, 1fr);
  height: clamp(18rem, 48vh, 38rem);
  min-height: 16rem;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  overflow: hidden;
  background: var(--panel);
}
.code-editor:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.code-gutter,
.code-editor textarea {
  box-sizing: border-box;
  font:
    0.85rem/1.65 ui-monospace,
    SFMono-Regular,
    Consolas,
    monospace;
  padding: 0.65rem 0.5rem;
  tab-size: 2;
}
@media (max-width: 739px),
  (max-width: 1100px) and (hover: none) and (pointer: coarse) {
  .code-gutter,
  .code-editor textarea {
    font-size: 16px;
  }
}
.code-gutter {
  overflow: hidden;
  text-align: right;
  color: var(--muted);
  background: var(--panel-hover);
  border-right: 1px solid var(--line);
  user-select: none;
  padding-bottom: 2rem;
}
.code-editor textarea {
  height: 100%;
  width: 100%;
  min-width: 0;
  margin: 0;
  border: 0;
  border-radius: 0;
  resize: none;
  background: transparent;
  color: var(--text);
  outline: none;
  overflow: auto;
  white-space: pre;
}
</style>
