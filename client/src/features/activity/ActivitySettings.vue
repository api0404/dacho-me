<script setup lang="ts">
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import { computed, nextTick, onMounted, ref } from "vue";
import { activityShortcutName, activityShortcutUrl, saveActivityShortcut } from "./shortcut";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";

interface Key { id: string; name: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }
interface Result { error?: string; capturedAt?: string; samples?: number; changed?: number; closed?: number; unchanged?: number; stale?: number; daysWritten?: number }
interface Settings {
  source: string | null;
  connected: boolean;
  timezone: string | null;
  keys: Key[];
  diagnostics: { attemptedAt: string; successfulAt: string | null; result: Result } | null;
  pending: { day: string; retryAvailableAt: string }[];
}

const settings = ref<Settings>();
const source = ref("");
const shortcutName = ref(activityShortcutName.value);
function saveShortcut() {
  try { saveActivityShortcut(shortcutName.value); error.value = ""; notice.value = shortcutName.value.trim() ? "Shortcut saved on this device." : "Shortcut removed from this device."; }
  catch { error.value = "Could not save the shortcut on this device. Check browser storage permissions."; }
}
const page = ref("");
const keyName = ref("iPhone Shortcut");
const token = ref("");
const tokenField = ref<HTMLInputElement>();
const busy = ref(false);
const error = ref("");
const notice = ref("");
const activeKeys = computed(() => settings.value?.keys.filter(key => !key.revokedAt) ?? []);
const previousKeys = computed(() => settings.value?.keys.filter(key => key.revokedAt) ?? []);
const endpoint = "https://dacho.me/api/activity/sync";
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const stamp = (iso: string) => dateTime.format(Date.parse(iso));
const json = (method: string, payload: unknown) => ({ method, body: JSON.stringify(payload) });

async function read() {
  settings.value = await apiJson<Settings>("/activity/settings");
  source.value = settings.value.source ?? "";
}

async function run(action: () => Promise<void>) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try { await action(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not update Activity settings."; }
  finally { busy.value = false; }
}

const saveSource = (id: string | null) => run(async () => {
  settings.value = await apiJson<Settings>("/activity/settings", json("PUT", { source: id }));
  source.value = settings.value.source ?? "";
  if (id === null) token.value = "";
  notice.value = id ? "Daily Activity table connected." : "Daily Activity table disconnected.";
});
function disconnectSource() { if (confirm("Disconnect the Daily Activity table? Existing steps will stay in Notion.")) void saveSource(null); }
const provision = () => run(async () => {
  await apiJson("/account/notion/setup", json("POST", { area: "activity", page: page.value }));
  await read();
  notice.value = "Daily Activity table connected.";
});
const issue = () => run(async () => {
  const key = await apiJson<{ token: string }>("/activity/keys", json("POST", { name: keyName.value }));
  token.value = key.token;
  await read();
  await nextTick();
  tokenField.value?.focus();
});
const revoke = (key: Key) => {
  if (!confirm("Revoke “" + key.name + "”? Shortcuts using it will stop syncing.")) return;
  void run(async () => {
    await apiJson("/activity/keys/" + encodeURIComponent(key.id), { method: "DELETE" });
    token.value = "";
    await read();
    notice.value = "Activity key revoked.";
  });
};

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

function reconcile(day: string, allowRetry = false) {
  if (allowRetry && !confirm("Allow another write only after confirming in Notion that the previous write didn't take effect for " + day + ".")) return;
  void run(async () => {
    const response = await apiJson<{ state: string }>("/activity/reconcile", json("POST", { day, allowRetry }));
    await read();
    notice.value = response.state === "confirmed" ? "Notion confirmed the pending write."
      : response.state === "retry_allowed" ? "You can run the Shortcut again for that date."
        : response.state === "clear" ? "There is no pending write for that date."
          : "Notion has not confirmed the write yet.";
  });
}
onMounted(() => { void run(read); });
</script>

<template>
  <section id="activity-settings" class="dashboard-panel dashboard-inset activity-settings">
    <div class="dashboard-heading">
      <h2>Apple Health</h2>
      <button type="button" :disabled="busy" @click="run(read)">Refresh sync status</button>
    </div>
    <p class="muted">Sync steps from Apple Health using your iPhone Shortcut.</p>
    <template v-if="settings"><ConnectionStatus :label="!settings.connected ? 'Notion disconnected' : !settings.source || !activeKeys.length ? 'Setup needed' : settings.diagnostics?.result.error ? 'Sync failed' : settings.diagnostics?.successfulAt ? 'Connected' : 'Awaiting first sync'" :failed="!!settings.diagnostics?.result.error" /><p v-if="settings.diagnostics?.successfulAt" class="muted">Last synced {{ stamp(settings.diagnostics.successfulAt) }}</p></template>
    <form class="activity-settings-group" @submit.prevent="saveShortcut">
      <h3>iPhone Shortcut</h3>
      <label>Activity shortcut name<input v-model="shortcutName" maxlength="120" autocomplete="off" spellcheck="false" placeholder="Exact name in Apple Shortcuts"></label>
      <p class="muted">Saved on this device and browser. Use the exact name from Apple Shortcuts. Leave empty to remove it.</p>
      <div class="actions"><button type="submit">Save shortcut</button><a v-if="activityShortcutUrl" :href="activityShortcutUrl" rel="external">Run shortcut</a><a href="shortcuts://" rel="external">Open Shortcuts</a></div>
    </form>
    <LoadingSkeleton v-if="!settings && !error" layout="form" :count="2" label="Loading Activity settings…" />
    <template v-if="settings">
      <p v-if="!settings.connected">Connect your <a href="/account#notion-connection">Notion integration in Account</a> to store daily steps.</p>
      <p v-else-if="settings.source" class="muted">Daily Activity is connected.<template v-if="settings.timezone"> Sync time zone: {{ settings.timezone }}.</template></p>
      <form v-else @submit.prevent="provision">
        <label>Notion parent page link
          <input v-model.trim="page" type="text" inputmode="url" maxlength="2048" required>
        </label>
        <button type="submit" :disabled="busy">Create Daily Activity table</button>
      </form>

      <details class="activity-advanced settings-disclosure"><summary>Advanced · keys, databases & diagnostics</summary>
      <details class="settings-disclosure" v-if="settings.connected">
        <summary>Daily Activity data source settings</summary>
        <form @submit.prevent="saveSource(source)">
          <label>Daily Activity data source ID
            <input v-model.trim="source" maxlength="36" autocomplete="off" spellcheck="false" required>
          </label>
          <div class="actions">
            <button type="submit" :disabled="busy">Validate and connect</button>
            <button v-if="settings.source" type="button" :disabled="busy" @click="disconnectSource">Disconnect table</button>
          </div>
        </form>
      </details>

      <div class="activity-settings-group">
        <h3>Shortcut keys</h3>
        <p class="muted">Use a dedicated key for each Shortcut. Keys allow step imports for this account.</p>
        <form v-if="settings.connected && settings.source" @submit.prevent="issue">
          <label>Activity key name<input v-model.trim="keyName" maxlength="80" required></label>
          <button type="submit" :disabled="busy">Create Activity key</button>
        </form>
        <div v-if="token" class="activity-new-key">
          <label>New Activity key<input ref="tokenField" :value="token" readonly spellcheck="false" autocomplete="off"></label>
          <p class="muted">Copy the key now. It is shown only when created.</p>
          <div class="actions"><button type="button" @click="copyToken">Copy key</button><button type="button" @click="token = ''">Hide key</button></div>
        </div>
        <ul v-if="activeKeys.length" class="activity-key-list">
          <li v-for="key in activeKeys" :key="key.id">
            <span>{{ key.name }}<small>{{ key.lastUsedAt ? "Last used " + stamp(key.lastUsedAt) : "Never used" }}</small></span>
            <button class="danger" type="button" :disabled="busy" :aria-label="'Revoke ' + key.name" @click="revoke(key)">Revoke</button>
          </li>
        </ul>
        <p v-else class="muted">No active keys.</p>
        <details class="settings-disclosure" v-if="previousKeys.length">
          <summary>Revoked keys</summary>
          <ul><li v-for="key in previousKeys" :key="key.id">{{ key.name }} · {{ stamp(key.revokedAt!) }}</li></ul>
        </details>
      </div>

      <div class="activity-settings-group">
        <h3>Sync diagnostics</h3>
        <template v-if="settings.diagnostics">
          <dl class="activity-diagnostics">
            <div><dt>Last attempt</dt><dd>{{ stamp(settings.diagnostics.attemptedAt) }}</dd></div>
            <div><dt>Last successful sync</dt><dd>{{ settings.diagnostics.successfulAt ? stamp(settings.diagnostics.successfulAt) : "None" }}</dd></div>
            <div v-if="settings.diagnostics.result.capturedAt"><dt>Capture time</dt><dd>{{ stamp(settings.diagnostics.result.capturedAt) }}</dd></div>
          </dl>
          <InlineNotice v-if="settings.diagnostics.result.error" tone="error">{{ settings.diagnostics.result.error }}</InlineNotice>
          <p v-else class="muted">{{ settings.diagnostics.result.samples }} hours received · {{ settings.diagnostics.result.changed }} changed · {{ settings.diagnostics.result.closed }} became complete · {{ settings.diagnostics.result.unchanged }} unchanged · {{ settings.diagnostics.result.stale }} stale · {{ settings.diagnostics.result.daysWritten }} days written</p>
        </template>
        <p v-else class="muted">No sync attempts yet.</p>
        <ul v-if="settings.pending.length" class="activity-key-list">
          <li v-for="write in settings.pending" :key="write.day">
            <span>{{ write.day }}<small>Waiting for Notion confirmation</small></span>
            <div class="actions">
              <button type="button" :disabled="busy" @click="reconcile(write.day)">Check write</button>
              <button v-if="Date.parse(write.retryAvailableAt) <= Date.now()" type="button" :disabled="busy" @click="reconcile(write.day, true)">Allow retry</button>
            </div>
          </li>
        </ul>
        <p v-if="settings.pending.length" class="muted">Check the date in Notion. If the write never took effect, refresh status after five minutes, allow a retry, and rerun that capture.</p>
      </div>
      </details>
    </template>

    <details class="settings-disclosure" v-if="!settings?.diagnostics?.successfulAt" class="activity-settings-group" open><summary>Set up your iPhone</summary><ol><li>Create or connect the Daily Activity table above.</li><li>Import your prepared step-sync Shortcut into Apple Shortcuts. Create an Activity key under Advanced and paste it into the Shortcut.</li><li>Save the Shortcut name above, run it and allow access to Steps.</li></ol></details>
    <details class="activity-settings-group settings-disclosure">
      <summary>Advanced Shortcut instructions</summary>
      <ol class="activity-shortcut-steps">
        <li>Open the prepared shortcut in Shortcuts and run it once to allow read access to Steps. If building it from scratch, use <strong>Find Health Samples</strong> with type <strong>Steps</strong>, and produce one total for each hour. Use one consistent Health source or an existing deduplicated total. Summing overlapping iPhone and Apple Watch samples can double count.</li>
        <li>Save the current date as <strong>Captured At</strong> before reading the samples. Set <strong>Window Start</strong> to the first local day you want to import. Use at most 365 previous calendar days. For a large first import, run the Shortcut in the foreground; Notion writes can take several minutes. Smaller historical batches are safer if the connection times out. For each date, start at the local start of day and advance the actual date by one hour with <strong>Adjust Date</strong> until the next start of day. A DST day can contain 23 or 25 hours.</li>
        <li>Use <strong>Format Date</strong> with custom format <code>yyyy-MM-dd'T'HH:mm:ssXXX</code> for each bucket start, Window Start, and Captured At. Keep the offset in every timestamp. Create a Text line as <code>timestamp|count</code> for each observed hour, then use <strong>Combine Text</strong> with <strong>New Lines</strong>. Leave an unobserved hour out and send <code>|0</code> only for an observed zero. Use plain whole numbers without digit grouping.</li>
        <li>Add a <strong>URL</strong> action with <code>{{ endpoint }}</code>. In <strong>Get Contents of URL</strong>, expand the action, set <strong>Method</strong> to <strong>POST</strong>, add the header <code>x-api-key</code> with the key above, and set <strong>Request Body</strong> to <strong>JSON</strong>.</li>
        <li>Add these JSON fields. Set <code>version</code> to the number <code>1</code> and all other fields to Text.
          <dl class="activity-shortcut-fields">
            <dt>source</dt><dd><code>apple_health</code></dd>
            <dt>device</dt><dd><code>iphone</code></dd>
            <dt>timezone</dt><dd><code>{{ settings?.timezone || 'Europe/Vienna' }}</code> or your IANA time zone on first sync</dd>
            <dt>windowStart</dt><dd>Formatted Window Start</dd>
            <dt>capturedAt</dt><dd>Formatted Captured At</dd>
            <dt>samples</dt><dd>Combined Text from the hourly lines</dd>
          </dl>
        </li>
        <li>Run once manually and check for <code>ok: true</code> and the received hour count. For an automatic run, create a <strong>Time of Day</strong> personal automation, select <strong>Run Immediately</strong> where available, and choose this Shortcut. An overlapping window, such as the last seven days, lets later runs fill gaps and refresh earlier hours. Keep the same sync time zone after the first import.</li>
      </ol>
      <p><a href="https://support.apple.com/en-euro/guide/shortcuts/apd58d46713f/ios" target="_blank" rel="noopener noreferrer">Apple’s guide to HTTP requests in Shortcuts</a></p>
    </details>
    <InlineNotice v-if="notice">{{ notice }}</InlineNotice>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  </section>
</template>

<style scoped>
.activity-settings :is(details, .activity-settings-group) { margin-top: 12px; }
.activity-settings-group { border-top: 1px solid var(--line); padding-top: 12px; }
.activity-settings summary { cursor: pointer; font-weight: 600; }
.activity-settings details[open] > form { margin-block-start: 8px; }
.activity-settings form { gap: 8px; }
.activity-key-list { list-style: none; margin: 8px 0; padding: 0; }
.activity-key-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding-block: 8px; border-bottom: 1px solid var(--line); }
.activity-new-key { margin-block: 10px; padding: 10px; border: 1px solid var(--line); border-radius: var(--control-radius); }
.activity-new-key input { width: min(100%, 30rem); }
.activity-diagnostics { display: flex; flex-wrap: wrap; gap: 8px 24px; }
.activity-diagnostics dd { margin: 0; color: var(--muted); }
.activity-shortcut-steps { display: grid; gap: 9px; max-width: 70ch; padding-inline-start: 1.4em; }
.activity-shortcut-steps code { overflow-wrap: anywhere; }
.activity-shortcut-fields { display: grid; grid-template-columns: minmax(0, max-content) minmax(0, 1fr); gap: 4px 10px; }
.activity-shortcut-fields dd { margin: 0; }
</style>
