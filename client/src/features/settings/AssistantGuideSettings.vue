<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { guideParts, type LiveValue } from "../../shared/assistant-guide";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";

type Guide = { content: string; revision: number };
const example = `Answer briefly and start with the result.
Correct an entry instead of logging it twice.
A "what if" question does not change my goals.

My weight: {{weight.week}}
My targets: {{targets}}`;

const saved = ref<Guide>();
const values = ref<LiveValue[]>([]);
const limit = ref(0);
const content = ref("");
const editor = ref<HTMLTextAreaElement>();
const busy = ref(false);
const error = ref("");
const message = ref("");

const parts = computed(() => guideParts(content.value.trim(), values.value));
const unknown = computed(() =>
  parts.value.filter((part) => part.kind === "unknown"),
);
const dirty = computed(
  () => !!saved.value && content.value.trim() !== saved.value.content,
);

async function load() {
  error.value = "";
  try {
    const result = await apiJson<
      Guide & { limit: number; values: LiveValue[] }
    >("/account/assistant-guide", { cache: "no-store" });
    saved.value = { content: result.content, revision: result.revision };
    content.value = result.content;
    values.value = result.values;
    limit.value = result.limit;
  } catch (cause) {
    error.value = errorMessage(cause, "Could not load the guide.");
  }
}

async function insert(event: Event) {
  const select = event.target as HTMLSelectElement;
  const name = select.value;
  select.value = "";
  const field = editor.value;
  if (!name || !field) return;
  const { selectionStart: start, selectionEnd: end } = field;
  const text = `{{${name}}}`;
  content.value =
    content.value.slice(0, start) + text + content.value.slice(end);
  await nextTick();
  field.focus();
  field.setSelectionRange(start + text.length, start + text.length);
}

async function save() {
  if (busy.value || !saved.value) return;
  busy.value = true;
  error.value = message.value = "";
  try {
    const result = await apiJson<Guide>("/account/assistant-guide", {
      method: "PUT",
      body: JSON.stringify({
        content: content.value,
        revision: saved.value.revision,
      }),
    });
    saved.value = { content: result.content, revision: result.revision };
    content.value = result.content;
    message.value = result.content ? "Guide saved." : "Guide removed.";
  } catch (cause) {
    error.value = errorMessage(cause, "Could not save the guide.");
  } finally {
    busy.value = false;
  }
}

function preventLosingChanges(event: BeforeUnloadEvent) {
  if (!dirty.value) return;
  event.preventDefault();
  event.returnValue = "";
}
onMounted(() => {
  window.addEventListener("beforeunload", preventLosingChanges);
  void load();
});
onBeforeUnmount(() =>
  window.removeEventListener("beforeunload", preventLosingChanges),
);
</script>

<template>
  <InlineNotice v-if="error && !saved" tone="error">
    {{ error }}
    <button type="button" @click="load">Retry</button>
  </InlineNotice>
  <LoadingSkeleton
    v-if="!saved && !error"
    layout="form"
    label="Loading guide…"
  />
  <template v-if="saved">
    <form
      class="dashboard-panel dashboard-inset guide-form"
      @submit.prevent="save"
    >
      <label for="assistant-guide">Your guide</label>
      <p id="assistant-guide-help" class="muted">
        Tell assistants how to answer and log for you. Every assistant connected
        to dacho.me can read this text.
      </p>
      <textarea
        id="assistant-guide"
        ref="editor"
        v-model="content"
        rows="12"
        :maxlength="limit"
        :placeholder="example"
        :disabled="busy"
        aria-describedby="assistant-guide-help"
        @input="message = ''"
      />
      <div class="guide-tools">
        <select
          aria-label="Insert a live value"
          :disabled="busy"
          @change="insert"
        >
          <option value="">Insert a live value…</option>
          <option v-for="value in values" :key="value.name" :value="value.name">
            {{ value.label }}
          </option>
        </select>
        <small class="muted"
          >{{ content.length.toLocaleString("en-US") }} /
          {{ limit.toLocaleString("en-US") }}</small
        >
      </div>
      <InlineNotice v-if="unknown.length" tone="error">
        Unknown live value: {{ unknown.map((part) => part.text).join(", ") }}
      </InlineNotice>
      <div class="guide-actions">
        <button
          type="submit"
          class="dashboard-primary"
          :disabled="busy || !dirty || !!unknown.length"
        >
          {{ busy ? "Saving…" : "Save guide" }}
        </button>
        <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
        <InlineNotice v-else-if="message && !dirty">{{ message }}</InlineNotice>
      </div>
    </form>
    <section
      v-if="content.trim()"
      class="dashboard-panel dashboard-inset"
      aria-labelledby="guide-preview-heading"
    >
      <h2 id="guide-preview-heading">What assistants read</h2>
      <p class="muted">
        Highlighted values are current each time an assistant asks. It only sees
        values it has permission to read.
      </p>
      <!-- prettier-ignore -->
      <p class="guide-preview"><template v-for="(part, index) in parts" :key="index"><mark v-if="part.kind !== 'text'" :data-kind="part.kind">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></p>
    </section>
  </template>
</template>

<style scoped>
.settings-detail .guide-form {
  display: grid;
  gap: 10px;
  max-inline-size: none;
}
.guide-form > label {
  font-weight: 600;
}
.guide-form p {
  margin: 0;
}
.guide-form textarea {
  box-sizing: border-box;
  inline-size: 100%;
  line-height: 1.55;
  resize: vertical;
}
.guide-tools,
.guide-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.guide-tools {
  justify-content: space-between;
}
.guide-tools select {
  max-inline-size: 100%;
}
.guide-preview {
  margin: 0;
  line-height: 1.55;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.guide-preview mark {
  border-radius: 4px;
  padding: 1px 4px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: inherit;
}
.guide-preview mark[data-kind="unknown"] {
  background: color-mix(in srgb, var(--danger) 18%, transparent);
}
</style>
