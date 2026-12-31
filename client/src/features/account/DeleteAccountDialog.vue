<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";

const props = defineProps<{
  email: string;
  targetId?: string;
}>();
const emit = defineEmits<{ close: []; deleted: [] }>();
const dialog = ref<HTMLDialogElement>();
const confirmation = ref("");
const password = ref("");
const busy = ref(false);
const error = ref("");

function cancel(event: Event) {
  if (busy.value) event.preventDefault();
}
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  const currentPassword = password.value;
  password.value = "";
  try {
    const endpoint = props.targetId
      ? "/admin/users/" + encodeURIComponent(props.targetId)
      : "/account/delete";
    await apiJson(endpoint, {
      method: "DELETE",
      body: JSON.stringify({
        password: currentPassword,
        ...(props.targetId && { email: confirmation.value }),
      }),
    });
    emit("deleted");
  } catch (cause) {
    error.value = errorMessage(cause, "Could not delete the account.");
  } finally {
    busy.value = false;
  }
}
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog
    ref="dialog"
    class="site-dialog account-delete-dialog"
    aria-labelledby="delete-account-title"
    @cancel="cancel"
    @close="emit('close')"
  >
    <h2 id="delete-account-title">
      {{ targetId ? "Delete account" : "Delete your account" }}
    </h2>
    <p>
      <strong>{{ email }}</strong>
    </p>
    <p>
      This permanently deletes the dacho.me account, profile, uploaded files,
      shared links, and app settings. Sessions and access keys are revoked.
    </p>
    <form @submit.prevent="submit">
      <label v-if="targetId"
        >Type the account’s email address
        <input
          v-model.trim="confirmation"
          type="email"
          autocomplete="off"
          maxlength="320"
          :disabled="busy"
          required
        />
      </label>
      <label
        >Your current password
        <input
          v-model="password"
          type="password"
          autocomplete="current-password"
          maxlength="128"
          :disabled="busy"
          required
        />
      </label>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button
          type="button"
          autofocus
          :disabled="busy"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button
          class="danger"
          type="submit"
          :disabled="
            busy ||
            !password ||
            (!!targetId && confirmation.toLowerCase() !== email.toLowerCase())
          "
        >
          {{ busy ? "Deleting…" : "Permanently delete account" }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.account-delete-dialog {
  --dialog-width: 480px;
  --dialog-padding: 24px;
}
.account-delete-dialog h2 {
  margin-top: 0;
}
.account-delete-dialog form {
  display: grid;
  gap: 12px;
}
.account-delete-dialog .actions {
  justify-content: flex-end;
  flex-wrap: wrap;
}
.account-delete-dialog strong {
  overflow-wrap: anywhere;
}
</style>
