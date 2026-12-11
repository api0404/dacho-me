<script setup lang="ts">
import {
  privacyHtml,
  supportIntroduction,
} from "../../../../server/src/domains/identity/public-information";
import InlineNotice from "../../shared/InlineNotice.vue";
import PageHeader from "../../shared/PageHeader.vue";
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";

const props = defineProps<{ pathname: string }>();
const privacy = computed(
  () => props.pathname.replace(/\/$/, "") === "/privacy",
);
const topics = [
  ["general", "General support"],
  ["account", "Account access"],
  ["invite", "Replacement invite"],
  ["report", "Report a public link"],
] as const;
const preferred = new URLSearchParams(location.search).get("topic");
const topic = ref(
  topics.find(([value]) => value === preferred)?.[0] ?? "general",
);
const email = ref("");
const details = ref("");
const loading = ref(false);
const sent = ref(false);
const error = ref("");

function title() {
  document.title = privacy.value ? "Privacy · dacho.me" : "Support · dacho.me";
}
onMounted(title);
watch(privacy, title);
async function submit() {
  if (loading.value) return;
  loading.value = true;
  sent.value = false;
  error.value = "";
  try {
    await apiJson("/support/request", {
      method: "POST",
      body: JSON.stringify({
        email: email.value,
        topic: topic.value,
        message: details.value,
      }),
    });
    sent.value = true;
    details.value = "";
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not send your message.";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="account-page page-grid site-frame">
    <PageHeader :title="privacy ? 'Privacy' : 'Support'" />
    <div
      v-if="privacy"
      class="page-body dashboard-stack site-information"
      v-html="privacyHtml"
    ></div>
    <div v-else class="page-body dashboard-stack site-information">
      <section class="dashboard-panel dashboard-inset">
        <h2>Contact support</h2>
        <p>{{ supportIntroduction }}</p>
        <form @submit.prevent="submit">
          <label
            >Reply email<input
              v-model.trim="email"
              type="email"
              autocomplete="email"
              maxlength="254"
              required
          /></label>
          <label
            >Topic<select v-model="topic">
              <option
                v-for="[value, label] in topics"
                :key="value"
                :value="value"
              >
                {{ label }}
              </option>
            </select></label
          >
          <label
            >Message<textarea
              v-model.trim="details"
              rows="5"
              minlength="5"
              maxlength="3000"
              required
            />
          </label>
          <button type="submit" :disabled="loading">
            {{ loading ? "Sending…" : "Send message" }}
          </button>
        </form>
        <InlineNotice v-if="sent"
          >Message sent. Support can reply to the email you
          provided.</InlineNotice
        >
        <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      </section>
    </div>
  </main>
</template>

<style scoped>
.site-information {
  max-width: 46rem;
}
.site-information :deep(h2) {
  margin: 0 0 0.5rem;
}
.site-information :deep(p) {
  margin: 0.5rem 0;
}
</style>
