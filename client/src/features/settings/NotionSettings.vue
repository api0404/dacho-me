<script setup lang="ts">
import { onMounted, ref } from "vue";
import DatePicker from "../../shared/DatePicker.vue";
import { apiJson } from "../../shared/api";
type Projection = {kind:string;from:string;to:string;ready:boolean;automatic:boolean;rollingDays:number|null;cleanupPending:boolean;provisionPending:boolean;lastSuccess:string|null;lastError:string|null};
type State = {enabled:boolean;connected:boolean;commandsAvailable:boolean;commands:{enabled:boolean;ready:boolean;pending:boolean;error:string|null};available:{kind:string;title:string}[];projections:Projection[]};
const state=ref<State|null>(null), busy=ref(false), error=ref(""), message=ref("");
const token=ref(""), parentId=ref(""), consent=ref(false), exportConsent=ref(false);
const sensitiveConsent=ref(false), commandConsent=ref(false), repairDatabase=ref(""), repairSource=ref(""), rollingDays=ref(30);
const kind=ref(""), from=ref(""), to=ref(""), preview=ref<{count:number;fields:string[]}|null>(null);
async function load(){state.value=await apiJson<State>("/notion-adapter",{cache:"no-store"});}
async function run(action:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value="";message.value="";
  try{await action();}catch(e){
    error.value=e instanceof Error?e.message:"Request failed.";
    if(state.value)await load().catch(()=>{});
  }finally{busy.value=false;}}
function post<T>(path:string,body:unknown){return apiJson<T>("/notion-adapter"+path,{method:"POST",body:JSON.stringify(body)});}
async function connect(){await run(async()=>{try{state.value=await post<State>("/connect",{token:token.value,parentId:parentId.value,consent:consent.value});}finally{token.value="";}});}
async function disconnect(){if(!window.confirm("Disconnect? Existing Notion copies remain and must be removed in Notion."))return;
  await run(async()=>{state.value=await apiJson<State>("/notion-adapter/connect",{method:"DELETE"});preview.value=null;});}
async function inspect(){await run(async()=>{preview.value=await post<{count:number;fields:string[]}>("/preview",{kind:kind.value,from:from.value,to:to.value});});}
async function provision(){await run(async()=>{state.value=await post<State>("/provision",{kind:kind.value,from:from.value,to:to.value,consent:exportConsent.value,sensitiveConsent:sensitiveConsent.value});preview.value=null;exportConsent.value=false;});}
async function sync(value:string){await run(async()=>{const r=await post<{changed:number;remaining:number}>("/sync",{kind:value});message.value=r.changed+" changes sent. "+r.remaining+" remaining.";await load();});}
async function automatic(p:Projection){await run(async()=>{state.value=await post<State>("/automatic",{kind:p.kind,enabled:!p.automatic});});}
async function commandToggle(){await run(async()=>{state.value=await post<State>("/commands",{enabled:!state.value?.commands.enabled,consent:commandConsent.value});});}
async function rotate(){await run(async()=>{try{state.value=await post<State>("/rotate",{token:token.value});}finally{token.value="";}});}
async function repair(p:Projection){if(!window.confirm("Reconcile managed remote identity?"))return;await run(async()=>{state.value=await post<State>("/repair",{kind:p.kind,confirm:true,databaseId:repairDatabase.value,sourceId:repairSource.value});});}
async function cleanup(p:Projection){if(!window.confirm("Archive the managed Notion copies? Canonical records are unchanged."))return;await run(async()=>{const r=await post<{remaining:number}>("/cleanup",{kind:p.kind,confirm:true});message.value=r.remaining+" remaining.";await load();});}
async function range(p:Projection,rolling:boolean){if(!window.confirm(p.kind==="places_daily"
    ? "Authorize this new export range for private daily location coverage? Managed copies outside the new range will be archived."
    : "Change export coverage? Managed copies outside the new range will be archived."))return;await run(async()=>{state.value=await post<State>("/range",{kind:p.kind,from:rolling?p.from:from.value,to:rolling?p.to:to.value,rollingDays:rolling?rollingDays.value:null,consent:true,sensitiveConsent:p.kind==="places_daily"});});}
async function repairCommands(){if(!window.confirm("Recover the dedicated command inbox?"))return;await run(async()=>{state.value=await post<State>("/commands/repair",{confirm:true,databaseId:repairDatabase.value,sourceId:repairSource.value});});}
onMounted(()=>{void run(load);});
</script>
<template>
  <section class="dashboard-panel dashboard-inset">
    <h2>Notion adapter</h2>
    <p>Optional read-only copies of selected tracker data. PostgreSQL remains authoritative. Never share private data with a workspace unless intended.</p>
    <p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p>
    <div v-if="state?.connected">
      <button type="button" :disabled="busy" @click="disconnect">Disconnect</button>
      <p>Existing copies remain in Notion after disconnecting.</p>
  </div>
    <p v-if="!state">Loading…</p>
    <p v-else-if="!state.enabled">Notion export is not enabled on this server.</p>
    <template v-else-if="!state.connected">
      <form @submit.prevent="connect">
        <p><label>Integration token <input v-model="token" type="password" autocomplete="off" required /></label></p>
        <p><label>Dedicated parent page ID <input v-model="parentId" required /></label></p>
        <p><label><input v-model="consent" type="checkbox" required /> I authorize this connection to Notion. Exports are selected separately.</label></p>
        <button type="submit" :disabled="busy || !consent">Connect</button>
      </form>
    </template>
    <template v-else>
      <form @submit.prevent="inspect">
        <p><label>Projection <select v-model="kind" required @change="preview=null;exportConsent=false;sensitiveConsent=false"><option value="">Select</option><option v-for="p in state.available.filter(p=>!state?.projections.some(q=>q.kind===p.kind))" :key="p.kind" :value="p.kind">{{p.title}}</option></select></label></p>
        <p><label>From <DatePicker v-model="from" label="From" required @update:model-value="preview=null;exportConsent=false;sensitiveConsent=false" /></label></p>
        <p><label>To <DatePicker v-model="to" label="To" required @update:model-value="preview=null;exportConsent=false;sensitiveConsent=false" /></label></p>
        <button :disabled="busy || !kind" type="submit">Preview fields and count</button>
      </form>
      <div v-if="preview">
        <p>{{preview.count}} records · {{preview.fields.join(", ")}}</p>
        <p>Food catalog, goals and milestones include all eligible records regardless of dates.</p>
        <p><label><input v-model="exportConsent" type="checkbox" /> Create a dedicated Notion data source for this data.</label></p>
        <p v-if="kind==='places_daily'"><label><input v-model="sensitiveConsent" type="checkbox"/> I separately authorize exporting private daily location coverage.</label></p>
        <button :disabled="busy || !exportConsent || (kind==='places_daily' && !sensitiveConsent)" type="button" @click="provision">Provision</button>
      </div>
      <div v-for="p in state.projections" :key="p.kind">
        <h3>{{p.kind.replaceAll("_"," ")}}</h3>
        <p>{{p.rollingDays ? "Rolling " + p.rollingDays + " days" : p.from + " – " + p.to}} · {{p.lastSuccess || "Not fully synced"}}</p>
        <p v-if="p.lastError">{{p.lastError}}</p>
        <p v-if="p.provisionPending">Provisioning outcome unknown. Review the destination before reconnecting.</p>
        <button v-if="p.ready && !p.cleanupPending" :disabled="busy" type="button" @click="sync(p.kind)">Sync next batch</button>
        <button v-if="p.ready && !p.cleanupPending" :disabled="busy" type="button" @click="automatic(p)">{{p.automatic?"Pause automatic sync":"Enable automatic sync"}}</button>
        <template v-if="p.provisionPending"><p><label>Existing database ID <input v-model="repairDatabase"/></label></p><p><label>Existing source ID <input v-model="repairSource"/></label></p></template>
        <button :disabled="busy" type="button" @click="repair(p)">Repair</button>
        <button v-if="p.ready" :disabled="busy" type="button" @click="cleanup(p)">Remove remote copies (next batch)</button>
        <template v-if="p.ready && !p.cleanupPending"><p><label>Rolling days <input v-model.number="rollingDays" type="number" min="1" :max="p.kind==='places_daily'?31:366"/></label></p><button :disabled="busy" type="button" @click="range(p,true)">Use rolling range</button><button :disabled="busy || !from || !to" type="button" @click="range(p,false)">Use dates entered above</button></template>
      </div>
      <h3>Rotate integration token</h3><form @submit.prevent="rotate"><input v-model="token" type="password" autocomplete="off" required aria-label="New integration token"/><button :disabled="busy" type="submit">Rotate token</button></form>
      <template v-if="state.commandsAvailable">
        <h3>Command Inbox</h3><p>Anyone with edit access to the inbox can submit permitted commands as this account. Use a private page. Only explicit submitted JSON commands are processed.</p>
        <p v-if="state.commands.error" role="alert">{{state.commands.error}}</p><template v-if="state.commands.pending"><p><label>Inbox database ID <input v-model="repairDatabase"/></label></p><p><label>Inbox source ID <input v-model="repairSource"/></label></p><button :disabled="busy" type="button" @click="repairCommands">Repair inbox</button></template>
        <p v-if="!state.commands.enabled"><label><input v-model="commandConsent" type="checkbox"/> I authorize writes from this private inbox.</label></p>
        <button :disabled="busy || (!state.commands.enabled && !commandConsent)" type="button" @click="commandToggle">{{state.commands.enabled?"Disable commands":"Enable commands"}}</button>
      </template>
    </template>
  </section>
</template>
