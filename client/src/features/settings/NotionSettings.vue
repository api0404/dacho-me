<script setup lang="ts">
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
type State = {guide?:{pageId:string;created:boolean}|null;guideError?:string|null;enabled:boolean;connected:boolean;commandsAvailable:boolean;commands:{enabled:boolean;ready:boolean;pending:boolean;error:string|null}};
const state=ref<State|null>(null), busy=ref(false), error=ref(""), message=ref("");
const token=ref(""), parentId=ref(""), consent=ref(false);
const guidePage=ref<string|null>(null), guideWarning=ref("");
const commandConsent=ref(false), repairDatabase=ref(""), repairSource=ref("");
async function load(){state.value=await apiJson<State>("/notion-adapter",{cache:"no-store"});}
async function run(action:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value="";message.value="";
  try{await action();}catch(e){
    error.value=e instanceof Error?e.message:"Request failed.";
    if(state.value)await load().catch(()=>{});
  }finally{busy.value=false;}}
function post<T>(path:string,body:unknown){return apiJson<T>("/notion-adapter"+path,{method:"POST",body:JSON.stringify(body)});}
function captureGuide(result:State){guidePage.value=result.guide?.pageId??null;guideWarning.value=result.guideError??"";}
async function connect(){await run(async()=>{try{state.value=await post<State>("/connect",{token:token.value,parentId:parentId.value,consent:consent.value});captureGuide(state.value);}finally{token.value="";}});}
async function ensureGuide(){await run(async()=>{state.value=await post<State>("/guide",{});captureGuide(state.value);message.value=state.value.guide?.created?"LLM guide created.":"Existing LLM guide found.";});}
async function disconnect(){if(!window.confirm("Disconnect? Existing Notion command pages remain."))return;
  await run(async()=>{state.value=await apiJson<State>("/notion-adapter/connect",{method:"DELETE"});guidePage.value=null;guideWarning.value="";});}
async function commandToggle(){await run(async()=>{state.value=await post<State>("/commands",{enabled:!state.value?.commands.enabled,consent:commandConsent.value});});}
async function rotate(){await run(async()=>{try{state.value=await post<State>("/rotate",{token:token.value});}finally{token.value="";}});}
async function repairCommands(){if(!window.confirm("Recover the dedicated command inbox?"))return;await run(async()=>{state.value=await post<State>("/commands/repair",{confirm:true,databaseId:repairDatabase.value,sourceId:repairSource.value});});}
onMounted(()=>{void run(load);});
</script>
<template>
  <section class="dashboard-panel dashboard-inset notion-settings">
    <div class="notion-header">
      <div><h2>Notion adapter</h2><p>Use the private Command Inbox to read and write live tracker data. PostgreSQL remains authoritative.</p></div>
      <span v-if="state?.connected" class="notion-status" :class="{ paused: !state.enabled }">{{ state.enabled ? "Connected" : "Paused" }}</span>
    </div>
    <p v-if="error" class="inline-notice" data-tone="error" role="alert">{{error}}</p>
    <p v-if="message" class="inline-notice" role="status">{{message}}</p>
    <p v-if="!state">Loading…</p>
    <p v-else-if="!state.enabled">Notion adapter is not enabled on this server.</p>
    <template v-else-if="!state.connected">
      <form @submit.prevent="connect">
        <p><label>Integration token <input v-model="token" type="password" autocomplete="off" required /></label></p>
        <p><label>Dedicated parent page ID <input v-model="parentId" required /></label></p>
        <p><label class="check"><input v-model="consent" type="checkbox" required /> I authorize this connection to Notion. Command access is authorized separately.</label></p>
        <button type="submit" :disabled="busy || !consent">Connect</button>
      </form>
    </template>
    <template v-else>
      <div class="notion-section-head">
        <div><h3>LLM documentation</h3><p>Setup creates a START HERE guide in the dedicated Notion parent. Existing guides are preserved.</p>
          <p v-if="guideWarning" role="status">{{guideWarning}}</p>
          <p v-if="guidePage"><a :href="'https://www.notion.so/'+guidePage.replaceAll('-','')" target="_blank" rel="noopener noreferrer">Open LLM guide</a></p>
        </div>
        <button type="button" :disabled="busy" @click="ensureGuide">Ensure LLM guide</button>
      </div>
      <details class="settings-disclosure notion-advanced"><summary>Rotate integration token</summary><form @submit.prevent="rotate"><input v-model="token" type="password" autocomplete="off" required aria-label="New integration token"/><button :disabled="busy" type="submit">Rotate token</button></form></details>
      <template v-if="state.commandsAvailable">
        <h3>Command Inbox</h3><p>Anyone with edit access to the inbox can submit permitted commands as this account. Use a private page. Only explicit submitted JSON commands are processed.</p>
        <p v-if="state.commands.error" role="alert">{{state.commands.error}}</p><template v-if="state.commands.pending"><p><label>Inbox database ID <input v-model="repairDatabase"/></label></p><p><label>Inbox source ID <input v-model="repairSource"/></label></p><button :disabled="busy" type="button" @click="repairCommands">Repair inbox</button></template>
        <p v-if="!state.commands.enabled"><label class="check"><input v-model="commandConsent" type="checkbox"/> I authorize permitted reads and writes from this private inbox.</label></p>
        <button :disabled="busy || (!state.commands.enabled && !commandConsent)" type="button" @click="commandToggle">{{state.commands.enabled?"Disable commands":"Enable commands"}}</button>
      </template>
    </template>
    <div v-if="state?.connected" class="notion-footer">
      <p>Disconnecting stops command processing and removes the local connection. Existing Notion pages remain.</p>
      <button type="button" class="danger" :disabled="busy" @click="disconnect">Disconnect</button>
    </div>
  </section>
</template>

<style scoped>
.notion-settings { display: grid; gap: 16px; min-width: 0; }
.notion-settings :where(h2,h3,p) { margin: 0; }
.notion-settings p { font-size: .88rem; line-height: 1.5; overflow-wrap: anywhere; }
.notion-settings h3 { font-size: .95rem; font-weight: 600; }
.notion-header, .notion-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.notion-header > div, .notion-section-head > div { min-width: 0; flex: 1 1 200px; display: grid; gap: 4px; }
.notion-status { color: var(--success); font-size: .82rem; padding: 4px 8px; border: 1px solid var(--line); border-radius: var(--control-radius); }
.notion-status.paused { color: var(--muted); }
.notion-settings .check { display: flex; align-items: flex-start; gap: 9px; color: var(--text); line-height: 1.4; }
.notion-settings input[type="checkbox"] { appearance: auto; width: 17px; height: 17px; min-height: 0; padding: 0; margin: 2px 0 0; flex: 0 0 17px; accent-color: var(--check-accent); }
.notion-settings :where(input:not([type="checkbox"]),select) { max-width: 100%; min-width: 0; box-sizing: border-box; }
.notion-settings button { max-width: 100%; white-space: normal; }
.notion-settings .actions { display: flex; gap: 8px; flex-wrap: wrap; }
.notion-advanced, .notion-footer { border-top: 1px solid var(--line); padding-top: 12px; }
.notion-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.notion-footer p { flex: 1 1 220px; }
.notion-settings form { max-width: 100%; }
.notion-settings form > p { display: grid; gap: 6px; }
.notion-settings form > p > label:not(.check) { display: grid; gap: 6px; }
.notion-settings :where(details > summary) { margin-bottom: 8px; }
</style>
