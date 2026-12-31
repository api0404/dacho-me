<script setup lang="ts">
import { copyText } from "../../shared/clipboard";
import { errorMessage } from "../../shared/errorMessage";
import { nextTick, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";

const props = defineProps<{
  defaultName: string;
  /** Address that a prepared Shortcut expects in front of the key. */
  address?: string;
}>();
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
    token.value = (props.address ? props.address + "|" : "") + key.token;
    emit("created");
    await nextTick();
    tokenField.value?.focus();
  } catch (cause) {
    error.value = errorMessage(cause, "Could not create the key.");
  } finally {
    busy.value = false;
  }
}
async function copyToken() {
  if (!(await copyText(token.value, tokenField.value)))
    notice.value = "Selected for copying.";
  else
    notice.value = props.address
      ? "Setup code copied."
      : "Activity key copied.";
}
function hide() {
  token.value = "";
  notice.value = "";
}
defineExpose({ hide });
</script>

<template>
  <form class="activity-key-form" @submit.prevent="issue">
    <label v-if="!address"
      >Activity key name<input v-model.trim="keyName" maxlength="80" required
    /></label>
    <button type="submit" :disabled="busy">
      {{ address ? "Create setup code" : "Create Activity key" }}
    </button>
  </form>
  <div v-if="token" class="activity-new-key">
    <label
      >{{ address ? "Setup code" : "New Activity key"
      }}<input
        ref="tokenField"
        :value="token"
        readonly
        spellcheck="false"
        autocomplete="off"
    /></label>
    <p class="muted">
      {{ address ? "Copy the code now." : "Copy the key now." }} It is shown
      only when created.
    </p>
    <div class="actions">
      <button type="button" @click="copyToken">
        {{ address ? "Copy code" : "Copy key" }}</button><button
        type="button"
        @click="hide"
      >
        Hide
      </button>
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
