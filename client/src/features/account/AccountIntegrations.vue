<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import type { ApiKeyRecord } from "../../shared/types";

const props = defineProps<{ canUpload: boolean }>();

type IssuedKey = { id: string; name: string; token: string };
const keys = ref<ApiKeyRecord[]>([]);
const issued = ref<IssuedKey>();
const name = ref("");
const busy = ref(false);
const loaded = ref(false);
const keysLoading = ref(true);
const message = ref("");
const tokenInput = ref<HTMLInputElement>();
const copyButton = ref<HTMLButtonElement>();
const createButton = ref<HTMLButtonElement>();

async function loadKeys() {
  try {
    keys.value = (await apiJson<{ apiKeys: ApiKeyRecord[] }>("/api-keys")).apiKeys;
    loaded.value = true;
  } catch (error) {
    message.value = error instanceof Error ? error.message : "Could not load upload keys.";
  } finally {
    keysLoading.value = false;
  }
}
const date = (value: number) => new Date(value).toLocaleDateString();

function downloadShareX(key: IssuedKey) {
  const suffix = key.id.slice(0, 6);
  const config = {
    Version: "17.0.0",
    Name: `dacho.me - ${key.name} (${suffix})`,
    DestinationType: "ImageUploader, TextUploader, FileUploader",
    RequestMethod: "POST",
    RequestURL: "https://dacho.me/api/upload",
    Body: "MultipartFormData",
    Arguments: { visibility: "public", expiry: "permanent", transcode: "false", keepLocation: "false", muteAudio: "false" },
    FileFormName: "file",
    Headers: { "x-api-key": key.token },
    URL: "{json:url}",
    ErrorMessage: "{json:error}",
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `dacho-${key.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${suffix}.sxcu`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function createKey(event: SubmitEvent) {
  const format = (event.submitter as HTMLButtonElement | null)?.value;
  busy.value = true;
  message.value = "";
  try {
    const key = await apiJson<IssuedKey>("/api-keys", { method: "POST", body: JSON.stringify({ name: name.value }) });
    name.value = "";
    if (format === "sharex") {
      downloadShareX(key);
      message.value = "ShareX configuration downloaded.";
    } else {
      issued.value = key;
      await nextTick();
      copyButton.value?.focus();
    }
    await loadKeys();
  } catch (error) {
    message.value = error instanceof Error ? error.message : "Could not create the upload key.";
  } finally { busy.value = false; }
}

async function copyKey() {
  if (!issued.value) return;
  try {
    await navigator.clipboard.writeText(issued.value.token);
    message.value = "Key copied.";
  } catch {
    tokenInput.value?.focus();
    tokenInput.value?.select();
    message.value = "Select and copy the key manually.";
  }
}

async function revoke(key: ApiKeyRecord) {
  if (!confirm(`Revoke the upload key “${key.name}”?`)) return;
  busy.value = true;
  try {
    await apiJson(`/api-keys/${encodeURIComponent(key.id)}`, { method: "DELETE" });
    if (issued.value?.id === key.id) issued.value = undefined;
    message.value = "Upload key revoked.";
    await loadKeys();
  } catch (error) {
    message.value = error instanceof Error ? error.message : "Could not revoke the key.";
  } finally { busy.value = false; }
}

watch(() => props.canUpload, allowed => { if (allowed && !loaded.value) { keysLoading.value = true; void loadKeys(); } else if (!allowed) keysLoading.value = false; }, { immediate: true });
</script>

<template>
  <section id="integrations" class="dashboard-panel dashboard-inset">
    <h2>ChatGPT</h2>
    <p><a href="/oauth/connections">Manage ChatGPT and Claude access</a></p>
    <h3 v-if="canUpload">File upload keys & ShareX</h3>
    <form v-if="canUpload" @submit.prevent="createKey">
      <label>Key name<input v-model.trim="name" maxlength="80" placeholder="iPhone Shortcut" autocomplete="off" required></label>
      <div class="actions">
        <button ref="createButton" type="submit" value="shortcut" :disabled="busy">Create iPhone key</button>
        <button type="submit" value="sharex" :disabled="busy">Create ShareX config</button>
      </div>
    </form>
    <div v-if="issued" class="upload-key-result">
      <p>Use <code>https://dacho.me/api/upload</code> with an <code>x-api-key</code> header and the <code>file</code> form field.</p>
      <label>iPhone upload key (shown once)<input ref="tokenInput" :value="issued.token" readonly autocomplete="off" spellcheck="false"></label>
      <div class="actions">
        <button ref="copyButton" type="button" @click="copyKey">Copy key</button>
        <button type="button" @click="issued = undefined; createButton?.focus()">Hide key</button>
      </div>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
    <div v-for="key in keys" :key="key.id" class="row">
      <span>{{ key.name }}<small>Created {{ date(key.createdAt) }}<template v-if="key.lastUsedAt"> · Last used {{ date(key.lastUsedAt) }}</template></small></span>
      <span v-if="key.revokedAt">Revoked</span>
      <button v-else type="button" class="danger" :disabled="busy" @click="revoke(key)">Revoke</button>
    </div>
    <LoadingSkeleton v-if="keysLoading" :count="2" label="Loading API keys…" />
    <p v-else-if="loaded && !keys.length">No API keys.</p>
  </section>
</template>

<style scoped>
h3 { margin-top: 24px; font-size: 0.95rem; font-weight: 600; }
.upload-key-result { margin-block: 20px; border-inline-start: 1px solid var(--line); padding-inline-start: 14px; overflow-wrap: anywhere; }
</style>
