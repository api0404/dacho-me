<script setup lang="ts">
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
type Projection = {kind:string;from:string;to:string;ready:boolean;provisionPending:boolean;lastSuccess:string|null;lastError:string|null};
type State = {enabled:boolean;connected:boolean;available:{kind:string;title:string}[];projections:Projection[]};
const state=ref<State|null>(null), busy=ref(false), error=ref(""), message=ref("");
const token=ref(""), parentId=ref(""), consent=ref(false), exportConsent=ref(false);
const kind=ref(""), from=ref(""), to=ref(""), preview=ref<{count:number;fields:string[]}|null>(null);
async function load(){state.value=await apiJson<State>("/notion-adapter",{cache:"no-store"});}
async function run(action:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value="";message.value="";
  try{await action();}catch(e){error.value=e instanceof Error?e.message:"Request failed.";}finally{busy.value=false;}}
function post<T>(path:string,body:unknown){return apiJson<T>("/notion-adapter"+path,{method:"POST",body:JSON.stringify(body)});}
async function connect(){await run(async()=>{try{state.value=await post<State>("/connect",{token:token.value,parentId:parentId.value,consent:consent.value});}finally{token.value="";}});}
async function disconnect(){if(!window.confirm("Disconnect? Existing Notion copies remain and must be removed in Notion."))return;
  await run(async()=>{state.value=await apiJson<State>("/notion-adapter/connect",{method:"DELETE"});preview.value=null;});}
async function inspect(){await run(async()=>{preview.value=await post<{count:number;fields:string[]}>("/preview",{kind:kind.value,from:from.value,to:to.value});});}
async function provision(){await run(async()=>{state.value=await post<State>("/provision",{kind:kind.value,from:from.value,to:to.value,consent:exportConsent.value});preview.value=null;exportConsent.value=false;});}
async function sync(value:string){await run(async()=>{const r=await post<{changed:number;remaining:number}>("/sync",{kind:value});message.value=r.changed+" changes sent. "+r.remaining+" remaining.";await load();});}
onMounted(()=>{void run(load);});
</script>
<template>
  <section class="dashboard-panel dashboard-inset">
    <h2>Notion adapter</h2>
    <p>Optional read-only copies of selected tracker data. PostgreSQL remains authoritative. Never share private data with a workspace unless intended.</p>
    <p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p>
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
      <button type="button" :disabled="busy" @click="disconnect">Disconnect</button>
      <p>Disconnect stops exports. Existing remote copies are not deleted.</p>
      <form @submit.prevent="inspect">
        <p><label>Projection <select v-model="kind" required @change="preview=null;exportConsent=false"><option value="">Select</option><option v-for="p in state.available.filter(p=>!state?.projections.some(q=>q.kind===p.kind))" :key="p.kind" :value="p.kind">{{p.title}}</option></select></label></p>
        <p><label>From <input v-model="from" type="date" required @change="preview=null;exportConsent=false" /></label></p>
        <p><label>To <input v-model="to" type="date" required @change="preview=null;exportConsent=false" /></label></p>
        <button :disabled="busy || !kind" type="submit">Preview fields and count</button>
      </form>
      <div v-if="preview">
        <p>{{preview.count}} records · {{preview.fields.join(", ")}}</p>
        <p>Food catalog, goals and milestones include all eligible records regardless of dates.</p>
        <p><label><input v-model="exportConsent" type="checkbox" /> Create a dedicated Notion data source for this data.</label></p>
        <button :disabled="busy || !exportConsent" type="button" @click="provision">Provision</button>
      </div>
      <div v-for="p in state.projections" :key="p.kind">
        <h3>{{p.kind.replaceAll("_"," ")}}</h3>
        <p>{{p.from}} – {{p.to}} · {{p.lastSuccess || "Not fully synced"}}</p>
        <p v-if="p.lastError">{{p.lastError}}</p>
        <p v-if="p.provisionPending">Provisioning outcome unknown. Review the destination before reconnecting.</p>
        <button v-if="p.ready" :disabled="busy" type="button" @click="sync(p.kind)">Sync next batch</button>
      </div>
    </template>
  </section>
</template>
