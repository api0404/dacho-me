<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import PageHeader from "../../shared/PageHeader.vue";
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";

const props = defineProps<{ pathname: string }>();
const privacy = computed(() => props.pathname.replace(/\/$/, "") === "/privacy");
const topics = [
  ["general", "General support"], ["account", "Account access"],
  ["invite", "Replacement invite"], ["report", "Report a public link"],
] as const;
const preferred = new URLSearchParams(location.search).get("topic");
const topic = ref(topics.find(([value]) => value === preferred)?.[0] ?? "general");
const email = ref("");
const details = ref("");
const loading = ref(false);
const sent = ref(false);
const error = ref("");

function title() { document.title = privacy.value ? "Privacy · dacho.me" : "Support · dacho.me"; }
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
      body: JSON.stringify({ email: email.value, topic: topic.value, message: details.value }),
    });
    sent.value = true;
    details.value = "";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not send your message.";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="account-page page-grid site-frame">
    <PageHeader :title="privacy ? 'Privacy' : 'Support'" />
    <div v-if="privacy" class="page-body dashboard-stack site-information">
      <section>
        <h2>What dacho.me stores</h2>
        <p>dacho.me stores your account, login sessions, profile, account settings, files you upload, collections and short links. The site uses session cookies to keep you signed in and to recognize access to protected links.</p>
        <p>Sign-up, verification, account recovery and support email are delivered through Mailgun.</p>
      </section>
      <section>
        <h2>What other people can see</h2>
        <p>Your uploaded files start private unless you choose a sharing option. Anyone with an unlisted public link can open it. If you publish a profile, its name, photo, bio and links can be visible publicly. Your account email stays private.</p>
      </section>
      <section>
        <h2>Connected services</h2>
        <p>Tracking records live in the Notion workspace you connect. dacho.me stores the connection credential and table settings to read and update those records. If you connect Boostcamp, dacho.me uses that connection to sync workouts to your Notion training log. Any AI assistant you connect to Notion uses its own authorization.</p>
      </section>
      <section>
        <h2>Managing your data</h2>
        <p>Download your account data as JSON in <a href="/account">Account</a> and export tracking records from each tracker. Download original uploads in <a href="/files">Files</a>. Account deletion removes dacho.me account data and access. Manage records stored in Notion from your Notion workspace.</p>
        <p><a href="/support">Contact support</a> with questions about your data.</p>
      </section>
    </div>
    <div v-else class="page-body dashboard-stack site-information">
      <section class="dashboard-panel dashboard-inset">
        <h2>Contact support</h2>
        <p>For a replacement invite, contact the person who invited you or send a request here. Include the public URL if you’re reporting a link. Leave passwords and integration tokens out of your message.</p>
        <form @submit.prevent="submit">
          <label>Reply email<input v-model.trim="email" type="email" autocomplete="email" maxlength="254" required></label>
          <label>Topic<select v-model="topic"><option v-for="[value, label] in topics" :key="value" :value="value">{{ label }}</option></select></label>
          <label>Message<textarea v-model.trim="details" rows="5" minlength="5" maxlength="3000" required /></label>
          <button type="submit" :disabled="loading">{{ loading ? "Sending…" : "Send message" }}</button>
        </form>
        <InlineNotice v-if="sent">Message sent. Support can reply to the email you provided.</InlineNotice>
        <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      </section>
    </div>
  </main>
</template>

<style scoped>
.site-information { max-width: 46rem; }
.site-information h2 { margin: 0 0 .5rem; }
.site-information p { margin: .5rem 0; }
</style>

