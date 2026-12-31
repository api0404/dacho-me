<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { appOrigin } from "../../shared/hosts";
import InlineNotice from "../../shared/InlineNotice.vue";
import { ref } from "vue";
import { requestJson } from "../../shared/api";

defineProps<{ canChangeEmail: boolean; email: string }>();

const currentPassword = ref("");
const newPassword = ref("");
const newEmail = ref("");
const saving = ref<"password" | "email">();
const message = ref("");
const error = ref("");

async function submit(kind: "password" | "email") {
  if (saving.value) return;
  saving.value = kind;
  message.value = "";
  error.value = "";
  try {
    if (kind === "password") {
      await requestJson("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: currentPassword.value,
          newPassword: newPassword.value,
          revokeOtherSessions: true,
        }),
      });
      currentPassword.value = "";
      newPassword.value = "";
      message.value = "Password updated. Your other sessions were signed out.";
    } else {
      await requestJson("/auth/change-email", {
        method: "POST",
        body: JSON.stringify({
          newEmail: newEmail.value.trim(),
          callbackURL: appOrigin + "/account",
        }),
      });
      newEmail.value = "";
      message.value =
        "Check your current inbox to approve the change, then verify the new address.";
    }
  } catch (cause) {
    error.value = errorMessage(cause, "Could not update your account.");
  } finally {
    saving.value = undefined;
  }
}
</script>

<template>
  <section class="dashboard-panel dashboard-inset" id="account-security">
    <h2>Account security</h2>
    <details class="settings-disclosure">
      <summary>Change password</summary>
      <form @submit.prevent="submit('password')">
        <label
          >Current password<input
            v-model="currentPassword"
            type="password"
            autocomplete="current-password"
            maxlength="128"
            required
        /></label>
        <label
          >New password (12+ characters)<input
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            minlength="12"
            maxlength="128"
            required
        /></label>
        <button type="submit" :disabled="!!saving">Update password</button>
      </form>
    </details>
    <details class="settings-disclosure" v-if="canChangeEmail">
      <summary>Change email address</summary>
      <form @submit.prevent="submit('email')">
        <p>Current email: {{ email }}. Confirm the change in both inboxes.</p>
        <label
          >New email address<input
            v-model.trim="newEmail"
            type="email"
            autocomplete="email"
            maxlength="254"
            required
        /></label>
        <button type="submit" :disabled="!!saving">Request email change</button>
      </form>
    </details>
    <InlineNotice v-if="message">{{ message }}</InlineNotice>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  </section>
</template>
