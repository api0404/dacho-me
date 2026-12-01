<script setup lang="ts">
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";

interface Area {
  key: string;
  label: string;
  href: string;
  ready: boolean;
}
interface SetupStatus { areas: Area[] }

const emit = defineEmits<{ changed: [] }>();
const connected = ref<boolean>();
const areas = ref<Area[]>();
const pending = computed(() => areas.value?.filter(area => !area.ready) ?? []);
const token = ref("");
const replacement = ref("");
const page = ref("");
const busy = ref(false);
const message = ref("");
const error = ref("");
const endpoint = "/account/notion";
const setupEndpoint = endpoint + "/setup";
function manualLink(area: Area) {
  const key = area.key === "training" ? "activity" : area.key === "activity" ? "apple-health" : ["weight", "body"].includes(area.key) ? "body" : "nutrition";
  return "/more?settings=" + key + (key === "apple-health" ? "" : "&advanced=databases");
}

async function run(action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  error.value = "";
  try { await action(); }
  catch (cause) {
    message.value = "";
    error.value = cause instanceof Error ? cause.message : "Notion setup could not finish. Try again.";
  } finally { busy.value = false; }
}

function json(method: string, body: object) {
  return { method, body: JSON.stringify(body) };
}

async function load() {
  await run(async () => {
    const [connection, setup] = await Promise.all([
      apiJson<{ connected: boolean }>(endpoint),
      apiJson<SetupStatus>(setupEndpoint),
    ]);
    connected.value = connection.connected;
    areas.value = setup.areas;
  });
}

async function saveToken(value: string) {
  const result = await apiJson<{ connected: boolean }>(endpoint, json("PUT", { token: value }));
  connected.value = result.connected;
  token.value = "";
  replacement.value = "";
  emit("changed");
}

async function setup() {
  await run(async () => {
    if (!connected.value) {
      message.value = "Checking your Notion integration…";
      await saveToken(token.value);
    }
    for (const area of pending.value) {
      message.value = "Setting up " + area.label + "…";
      const result = await apiJson<SetupStatus>(setupEndpoint, json("POST", { area: area.key, page: page.value }));
      areas.value = result.areas;
      emit("changed");
    }
    message.value = "Notion setup complete. Your tables are ready.";
  });
}

function disconnect() {
  if (!confirm("Disconnect Notion? You can reconnect later using the same tables.")) return;
  void run(async () => {
    await apiJson(endpoint, { method: "DELETE" });
    connected.value = false;
    message.value = "Notion disconnected.";
    emit("changed");
  });
}

onMounted(() => { void load(); });
</script>

<template>
  <section id="notion-connection" class="dashboard-panel dashboard-inset" :aria-busy="busy">
    <h2>Notion</h2>
    <ConnectionStatus v-if="connected !== undefined" :label="!connected ? 'Disconnected' : pending.length ? 'Partially configured' : 'Connected'" />
    <LoadingSkeleton v-if="!areas && !error" label="Loading Notion setup…" />

    <template v-if="areas">
      <ul class="notion-setup-modules" aria-label="Notion modules">
        <li v-for="area in areas" :key="area.key">
          <a :href="manualLink(area)">{{ area.label }}</a>
          <small v-if="area.ready">{{ connected ? "Ready" : "Tables saved" }}</small>
          <small v-else>Needs setup</small>
        </li>
      </ul>

      <form v-if="pending.length" class="notion-setup-form" @submit.prevent="setup">
        <fieldset :disabled="busy">
          <div v-if="!connected" class="notion-setup-step">
            <h3>Create a Notion integration</h3>
            <p class="muted">In <a href="https://app.notion.com/developers/connections" target="_blank" rel="noopener noreferrer">Notion connections</a>, create an <strong>API token</strong> connection in your workspace. Enable reading, inserting, and updating content.</p>
            <label>Integration token
              <input v-model.trim="token" type="password" maxlength="256" autocomplete="off" required>
            </label>
          </div>
          <div class="notion-setup-step">
            <h3>Share a page for your tables</h3>
            <p class="muted">Create a blank page in Notion. On that page, open <strong>••• → Add connections</strong>, select your integration, then copy the page link.</p>
            <label>Notion page link
              <input v-model.trim="page" type="text" inputmode="url" placeholder="https://app.notion.com/…" maxlength="2048" autocomplete="off" spellcheck="false" required>
            </label>
          </div>
          <div class="actions">
            <button type="submit">{{ busy ? "Setting up…" : "Create and connect tables" }}</button>
          </div>
        </fieldset>
      </form>
      <p v-else-if="!message" class="muted">{{ connected ? "Your Notion tables are ready to use." : "Reconnect your integration to use your saved tables." }}</p>

      <details v-if="pending.length || connected" class="notion-setup-manual">
        <summary>Manage connection · advanced</summary>
        <p v-if="pending.length" class="muted">
          Already have tables? Connect your integration here, then enter their data source IDs in
          <template v-for="(area, index) in areas" :key="area.key">
            <span v-if="index"> · </span><a :href="manualLink(area)">{{ area.label }}</a>
          </template>.
        </p>
        <form @submit.prevent="run(async () => { await saveToken(replacement); message = 'Notion integration verified and saved.'; })">
          <label>{{ connected ? "New integration token" : "Integration token" }}
            <input v-model.trim="replacement" type="password" maxlength="256" autocomplete="off" :disabled="busy" required>
          </label>
          <div class="actions">
            <button type="submit" :disabled="busy">{{ connected ? "Replace token" : "Save token" }}</button>
            <button v-if="connected" type="button" :disabled="busy" @click="disconnect">Disconnect Notion</button>
          </div>
        </form>
      </details>
      <form v-else @submit.prevent="run(async () => { await saveToken(replacement); message = 'Notion reconnected.'; })">
        <label>Integration token
          <input v-model.trim="replacement" type="password" maxlength="256" autocomplete="off" :disabled="busy" required>
        </label>
        <div class="actions"><button type="submit" :disabled="busy">Reconnect Notion</button></div>
      </form>
    </template>

    <InlineNotice v-if="message">{{ message }}</InlineNotice>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <button v-if="!areas && !busy && error" type="button" @click="load">Retry loading setup</button>
  </section>
</template>


<style scoped>
#notion-connection { display: grid; gap: 14px; align-content: start; }
#notion-connection > :is(h2, p, ul, details, form) { margin: 0; }
#notion-connection .notion-setup-modules {
  display: grid;
  gap: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  overflow: hidden;
}
#notion-connection .notion-setup-modules li {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 10px 14px;
  border: 0;
  border-radius: 0;
}
#notion-connection .notion-setup-modules li + li { border-top: 1px solid var(--line); }
#notion-connection .notion-setup-modules li:is(:hover, :focus-within) { background: var(--panel-hover); }
.notion-setup-modules a { min-width: 0; overflow-wrap: anywhere; text-decoration: none; }
.notion-setup-modules a::after { content: ""; position: absolute; inset: 0; }
.notion-setup-modules a:focus-visible { outline: none; }
.notion-setup-modules a:focus-visible::after { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
.notion-setup-modules small { color: var(--muted); flex-shrink: 0; font-size: .82rem; }
#notion-connection form { min-width: 0; max-width: none; }
.notion-setup-form fieldset { display: grid; gap: 16px; margin: 0; padding: 0; border: 0; min-width: 0; }
.notion-setup-step { display: grid; gap: 6px; }
.notion-setup-step :is(h3,p) { margin: 0; }
.notion-setup-step label { margin-top: 3px; }
#notion-connection .notion-setup-manual { padding: 12px 0 0; border-top: 1px solid var(--line); }
#notion-connection .notion-setup-manual summary { min-height: 0; padding: 4px 0; cursor: pointer; }
#notion-connection .notion-setup-manual form { margin-top: 12px; }
</style>
