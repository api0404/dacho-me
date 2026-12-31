<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { ref } from "vue";
import { signOutBrowser } from "../../shared/session";

const busy = ref(false);
const error = ref("");
async function signOut() {
  busy.value = true;
  error.value = "";
  try {
    await signOutBrowser();
  } catch (cause) {
    error.value = errorMessage(cause, "Could not sign out.");
    busy.value = false;
  }
}
</script>

<template>
  <button class="nav-sign-out" type="button" :disabled="busy" @click="signOut">
    <slot name="icon" />{{ busy ? "Signing out…" : "Sign out" }}
  </button>
  <span v-if="error" class="nav-sign-out-error" role="alert">{{ error }}</span>
</template>
