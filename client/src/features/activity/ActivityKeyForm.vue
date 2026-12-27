<script setup lang="ts">
import { nextTick, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";

const props = defineProps<{ defaultName: string }>();
const emit = defineEmits<{ created: [] }>();
const keyName = ref(props.defaultName),
  token = ref(""),
  tokenField = ref<HTMLInputElement>(),
  busy = ref(false),
  notice = ref(""),
  error = ref("");
async function issue() {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    const key = await apiJson<{ token: string }>("/activity/keys", {
      method: "POST",
      body: JSON.stringify({ name: keyName.value }),
    });
    token.value = key.token;
    emit("created");
    await nextTick();
    tokenField.value?.focus();
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not create the key.";
  } finally {
    busy.value = false;
  }
}
async function copyToken() {
  try {
    await navigator.clipboard.writeText(token.value);
    notice.value = "Activity key copied.";
  } catch {
    tokenField.value?.focus();
    tokenField.value?.select();
    notice.value = "The key is selected for copying.";
  }
}
function hide() {
  token.value = "";
  notice.value = "";
}
defineExpose({ hide });
</script>

<template>
  <form class="activity-key-form" @submit.prevent="issue">
    <label
      >Activity key name<input v-model.trim="keyName" maxlength="80" required
    /></label>
    <button type="submit" :disabled="busy">Create Activity key</button>
  </form>
  <div v-if="token" class="activity-new-key">
    <label
      >New Activity key<input
        ref="tokenField"
        :value="token"
        readonly
        spellcheck="false"
        autocomplete="off"
    /></label>
    <p class="muted">Copy the key now. It is shown only when created.</p>
    <div class="actions">
      <button type="button" @click="copyToken">Copy key</button
      ><button type="button" @click="hide">Hide key</button>
    </div>
  </div>
  <InlineNotice v-if="notice">{{ notice }}</InlineNotice>
  <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
</template>

<style scoped>
.activity-key-form {
  gap: 8px;
}
.activity-new-key {
  margin-block: 10px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.activity-new-key input {
  width: min(100%, 30rem);
}
</style>
