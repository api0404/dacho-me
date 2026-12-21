<script setup lang="ts">
import { publicOrigin } from "../../shared/hosts";
import { computed, nextTick, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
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
const shortcutButton = ref<HTMLButtonElement>();
const sharexButton = ref<HTMLButtonElement>();
const dialog = ref<HTMLDialogElement>();
const nameInput = ref<HTMLInputElement>();
const setup = ref<"shortcut" | "sharex">("shortcut");
const activeKeys = computed(() => keys.value.filter((key) => !key.revokedAt));
const revokedKeys = computed(() => keys.value.filter((key) => !!key.revokedAt));
const setupError = ref("");
async function openSetup(format: "shortcut" | "sharex") {
  setup.value = format;
  name.value = format === "shortcut" ? "iPhone Shortcut" : "ShareX";
  setupError.value = "";
  issued.value = undefined;
  message.value = "";
  dialog.value?.showModal();
  await nextTick();
  nameInput.value?.select();
}
function closeSetup() {
  if (!busy.value) dialog.value?.close();
}
function onSetupClose() {
  issued.value = undefined;
  name.value = "";
  setupError.value = "";
  (setup.value === "shortcut" ? shortcutButton : sharexButton).value?.focus();
}

async function loadKeys() {
  try {
    keys.value = (
      await apiJson<{ apiKeys: ApiKeyRecord[] }>("/api-keys")
    ).apiKeys;
    loaded.value = true;
  } catch (error) {
    message.value =
      error instanceof Error ? error.message : "Could not load upload keys.";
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
    RequestURL: publicOrigin + "/api/upload",
    Body: "MultipartFormData",
    Arguments: {
      visibility: "public",
      expiry: "permanent",
      transcode: "false",
      keepLocation: "false",
      muteAudio: "false",
    },
    FileFormName: "file",
    Headers: { "x-api-key": key.token },
    URL: "{json:url}",
    ErrorMessage: "{json:error}",
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `dacho-${key.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${suffix}.sxcu`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function createKey() {
  if (busy.value || !name.value) return;
  const format = setup.value;
  busy.value = true;
  setupError.value = "";
  message.value = "";
  try {
    const key = await apiJson<IssuedKey>("/api-keys", {
      method: "POST",
      body: JSON.stringify({ name: name.value }),
    });
    name.value = "";
    if (format === "sharex") {
      downloadShareX(key);
      message.value = "ShareX configuration downloaded.";
      dialog.value?.close();
    } else {
      issued.value = key;
      await nextTick();
      copyButton.value?.focus();
    }
    await loadKeys();
  } catch (error) {
    setupError.value =
      error instanceof Error
        ? error.message
        : "Could not create the upload key.";
  } finally {
    busy.value = false;
  }
}

async function copyKey() {
  if (!issued.value) return;
  try {
    await navigator.clipboard.writeText(issued.value.token);
    setupError.value = "";
    message.value = "Key copied.";
  } catch {
    tokenInput.value?.focus();
    tokenInput.value?.select();
    setupError.value = "Select and copy the key manually.";
  }
}

async function revoke(key: ApiKeyRecord) {
  if (!confirm(`Revoke the upload key “${key.name}”?`)) return;
  busy.value = true;
  try {
    await apiJson(`/api-keys/${encodeURIComponent(key.id)}`, {
      method: "DELETE",
    });
    if (issued.value?.id === key.id) issued.value = undefined;
    message.value = "Upload key revoked.";
    await loadKeys();
  } catch (error) {
    message.value =
      error instanceof Error ? error.message : "Could not revoke the key.";
  } finally {
    busy.value = false;
  }
}

watch(
  () => props.canUpload,
  (allowed) => {
    if (allowed && !loaded.value) {
      keysLoading.value = true;
      void loadKeys();
    } else if (!allowed) keysLoading.value = false;
  },
  { immediate: true },
);
</script>

<template>
  <div id="integrations" class="integration-stack">
    <section
      v-if="!canUpload"
      class="dashboard-panel dashboard-inset integration-panel"
    >
      <div class="integration-heading">
        <AppIcon name="integrations" :size="23" />
        <div>
          <h2>AI assistants</h2>
          <p>Connect AI assistants to your personal data via MCP.</p>
        </div>
      </div>
      <a class="integration-link integration-row" href="/oauth/connections">
        <div>
          <strong>ChatGPT &amp; Claude</strong
          ><small
            >Review granted permissions, connection expiry and access.</small
          >
        </div>
        <span class="integration-link-label"
          >Manage access <AppIcon name="right" :size="17"
        /></span>
      </a>
    </section>
    <template v-if="canUpload">
      <section class="dashboard-panel dashboard-inset integration-panel">
        <div class="integration-heading">
          <AppIcon name="file" :size="23" />
          <div>
            <h2>File upload integrations</h2>
            <p>Upload files from external devices and applications.</p>
          </div>
        </div>
        <div class="integration-row">
          <AppIcon name="phone" :size="21" />
          <div>
            <strong>iOS Shortcuts</strong
            ><small>Upload directly from an iPhone shortcut.</small>
          </div>
          <button
            ref="shortcutButton"
            type="button"
            :disabled="busy"
            @click="openSetup('shortcut')"
          >
            Set up
          </button>
        </div>
        <div class="integration-row">
          <AppIcon name="file" :size="21" />
          <div>
            <strong>ShareX</strong
            ><small>Import a Windows uploader configuration.</small>
          </div>
          <button
            ref="sharexButton"
            type="button"
            :disabled="busy"
            @click="openSetup('sharex')"
          >
            Create config
          </button>
        </div>
      </section>
      <section class="dashboard-panel dashboard-inset integration-panel">
        <div class="integration-heading">
          <AppIcon name="security" :size="23" />
          <div>
            <h2>Active upload keys</h2>
            <p>
              Manage individual upload credentials. Revocation stops future
              uploads.
            </p>
          </div>
          <small v-if="loaded" class="key-count"
            >{{ activeKeys.length }} active</small
          >
        </div>
        <LoadingSkeleton
          v-if="keysLoading"
          :count="2"
          label="Loading API keys…"
        />
        <p v-else-if="!loaded">
          Upload keys could not be loaded.
          <button type="button" @click="loadKeys">Retry</button>
        </p>
        <p v-else-if="!activeKeys.length" class="integration-empty">
          No active upload keys. Set up an integration above to create one.
        </p>
        <div v-for="key in activeKeys" :key="key.id" class="integration-row">
          <AppIcon name="security" :size="19" />
          <div>
            <strong>{{ key.name }}</strong><small
              >Created {{ date(key.createdAt) }} ·
              {{
                key.lastUsedAt
                  ? "Last used " + date(key.lastUsedAt)
                  : "Never used"
              }}</small
            >
          </div>
          <button
            type="button"
            class="danger"
            :disabled="busy"
            @click="revoke(key)"
          >
            Revoke
          </button>
        </div>
        <details v-if="revokedKeys.length" class="revoked-keys">
          <summary>Revoked keys ({{ revokedKeys.length }})</summary>
          <div v-for="key in revokedKeys" :key="key.id" class="integration-row">
            <div>
              <strong>{{ key.name }}</strong><small
                >Revoked {{ date(key.revokedAt!) }}</small
              >
            </div>
          </div>
        </details>
        <p v-if="message && !issued" role="status">{{ message }}</p>
      </section>
      <dialog
        ref="dialog"
        class="integration-dialog"
        aria-labelledby="upload-setup-title"
        @close="onSetupClose"
        @cancel="busy && $event.preventDefault()"
      >
        <h2 id="upload-setup-title">
          {{
            issued
              ? "Your upload key"
              : setup === "shortcut"
                ? "Set up iOS Shortcuts"
                : "Set up ShareX"
          }}
        </h2>
        <template v-if="issued">
          <p>
            Use <code>{{ publicOrigin }}/api/upload</code> with an
            <code>x-api-key</code> header and the <code>file</code> form field.
            Save this key securely; it is shown only once.
          </p>
          <label
            >Upload key<input
              ref="tokenInput"
              :value="issued.token"
              readonly
              autocomplete="off"
              spellcheck="false"
          /></label>
          <div class="actions">
            <button ref="copyButton" type="button" @click="copyKey">
              Copy key</button
            ><button type="button" :disabled="busy" @click="closeSetup">
              Done
            </button>
          </div>
          <p v-if="message" role="status">{{ message }}</p>
        </template>
        <form v-else @submit.prevent="createKey">
          <p>
            {{
              setup === "shortcut"
                ? "Create a dedicated upload key for your shortcut."
                : "Download a configuration containing a new upload key. Keep it private. The generated configuration uploads files publicly by default."
            }}
          </p>
          <label
            >Key name<input
              ref="nameInput"
              v-model.trim="name"
              maxlength="80"
              autocomplete="off"
              required
              :disabled="busy"
          /></label>
          <div class="actions">
            <button type="button" :disabled="busy" @click="closeSetup">
              Cancel</button
            ><button type="submit" :disabled="busy || !name">
              {{
                busy
                  ? "Creating…"
                  : setup === "shortcut"
                    ? "Create iPhone key"
                    : "Create ShareX config"
              }}
            </button>
          </div>
        </form>
        <p v-if="setupError" role="alert">{{ setupError }}</p>
      </dialog>
    </template>
  </div>
</template>

<style scoped>
.integration-stack {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.integration-heading {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 16px;
}
.integration-heading > .app-icon {
  flex: none;
  margin-top: 3px;
  color: var(--muted);
}
.integration-heading > div {
  flex: 1;
  min-width: 0;
}
.integration-heading h2 {
  margin: 0 0 4px;
  font-size: 1.04rem;
}
.integration-heading p,
.integration-empty {
  margin: 0;
  color: var(--muted);
  font-size: 0.86rem;
  line-height: 1.5;
}
.integration-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 0;
  border-top: 1px solid var(--line);
  min-width: 0;
}
.integration-row:last-child {
  padding-bottom: 0;
}
.integration-row > .app-icon {
  color: var(--muted);
  flex: none;
}
.integration-row > div {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.integration-row strong {
  font-size: 0.93rem;
  font-weight: 550;
}
.integration-row small {
  display: block;
  font-size: 0.8rem;
  color: var(--muted);
  line-height: 1.5;
  margin-top: 3px;
}
.integration-row button {
  flex: none;
}
.integration-link {
  color: var(--text);
  text-decoration: none;
}
.integration-link:hover strong {
  text-decoration: underline;
}
.integration-link-label {
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  color: var(--muted);
  font-size: 0.85rem;
}
.key-count {
  color: var(--muted);
  white-space: nowrap;
  font-size: 0.8rem;
}
.revoked-keys {
  border-top: 1px solid var(--line);
  margin-top: 14px;
  padding-top: 12px;
  color: var(--muted);
}
.revoked-keys summary {
  cursor: pointer;
  font-size: 0.85rem;
}
.revoked-keys .integration-row {
  margin-top: 8px;
}
.integration-dialog {
  width: min(440px, calc(100% - 32px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  background: var(--panel);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--panel-radius);
  padding: 22px;
}
.integration-dialog::backdrop {
  background: rgba(0, 0, 0, 0.55);
}
.integration-dialog h2 {
  margin: 0 0 12px;
  font-size: 1.15rem;
}
.integration-dialog p {
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.integration-dialog input {
  width: 100%;
  min-width: 0;
}
.integration-dialog .actions {
  justify-content: flex-end;
  flex-wrap: wrap;
}
@media (max-width: 480px) {
  .integration-row {
    flex-wrap: wrap;
  }
  .integration-row > div {
    flex-basis: 60%;
  }
  .integration-row button,
  .integration-link-label {
    margin-inline-start: auto;
  }
}
</style>
