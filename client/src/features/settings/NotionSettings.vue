<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import DatePicker from "../../shared/DatePicker.vue";
import { apiJson } from "../../shared/api";
type Projection = {kind:string;from:string;to:string;ready:boolean;automatic:boolean;rollingDays:number|null;cleanupPending:boolean;provisionPending:boolean;lastSuccess:string|null;lastError:string|null};
type State = {guide?:{pageId:string;created:boolean}|null;guideError?:string|null;enabled:boolean;connected:boolean;commandsAvailable:boolean;commands:{enabled:boolean;ready:boolean;pending:boolean;error:string|null};available:{kind:string;title:string}[];projections:Projection[]};
const state=ref<State|null>(null), busy=ref(false), error=ref(""), message=ref("");
const token=ref(""), parentId=ref(""), consent=ref(false), exportConsent=ref(false);
const guidePage=ref<string|null>(null), guideWarning=ref("");
const sensitiveConsent=ref(false), commandConsent=ref(false), repairDatabase=ref(""), repairSource=ref(""), rollingDays=ref(30);
const kind=ref(""), from=ref(""), to=ref(""), preview=ref<{count:number;fields:string[]}|null>(null);
type Choice = { kind: string; title: string; days: number; all: boolean; selected: boolean };
type BatchPreview = { kind: string; title: string; from: string; to: string; rollingDays: number | null; count: number; fields: string[]; error?: string };
const setupOpen = ref(false), choices = ref<Choice[]>([]), batchPreview = ref<BatchPreview[]>([]);
const batchConsent = ref(false), placesConsent = ref(false), autoSync = ref(true), rolling = ref(true), progress = ref("");
const allKinds = new Set(["foods", "goals", "milestones", "training_plan"]);
const sensitive = (kind:string) => kind==="places_daily"||kind==="places_by_zone";
const maxDays = (kind:string) => sensitive(kind)||kind==="gym_occupancy"?31:kind==="movement_hourly"?90:366;
const recommended = (kind:string) => !sensitive(kind)&&kind!=="movement_hourly"&&kind!=="gym_occupancy";
const defaults: Record<string, number> = { weight:365, body:365, nutrition_days:90, nutrition_entries:90,
  training_sessions:365, training_sets:90, movement:90, places_daily:31, places_by_zone:31, movement_hourly:30, gym_occupancy:31 };
const order = ["weight","nutrition_days","nutrition_entries","foods","body","training_sessions","training_sets","goals","milestones","movement","training_plan","movement_hourly","gym_occupancy","places_daily","places_by_zone"];
const available = computed(() => (state.value?.available ?? []).filter(p => !state.value?.projections.some(q => q.kind === p.kind)));
const selected = computed(() => choices.value.filter(p => p.selected && available.value.some(a => a.kind === p.kind)));
const batchReady = computed(() => selected.value.length > 0 && batchPreview.value.length === selected.value.length && batchPreview.value.every(p => !p.error));
const hasPlaces = computed(() => selected.value.some(p => sensitive(p.kind)));
function resetPreview() { batchPreview.value = []; batchConsent.value = false; placesConsent.value = false; }
function openSetup() {
  choices.value = available.value.map(p => ({ ...p, days: defaults[p.kind] ?? 90, all: allKinds.has(p.kind), selected: recommended(p.kind) }))
    .sort((a,b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  resetPreview(); setupOpen.value = true;
}
function chooseAll(value: boolean) { for (const p of choices.value) p.selected = value && recommended(p.kind); resetPreview(); }
function rangeFor(p: Choice) {
  const to = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Vienna", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date());
  const days = p.all ? 1 : p.days;
  if (!Number.isInteger(days) || days < 1 || days > maxDays(p.kind)) throw new Error("Choose a valid number of days for " + p.title + ".");
  const date = new Date(to + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - days + 1);
  return { from: date.toISOString().slice(0,10), to, rollingDays: rolling.value && !p.all ? days : null };
}
async function previewBatch() {
  await run(async () => {
    resetPreview();
    const planned = selected.value.map(p => ({ kind:p.kind, title:p.title, ...rangeFor(p) }));
    const rows: BatchPreview[] = [];
    for (const p of planned) {
      progress.value = "Checking " + p.title + "…";
      try {
        const data = await post<{count:number;fields:string[]}>("/preview", { kind:p.kind, from:p.from, to:p.to });
        rows.push({ ...p, ...data });
      } catch (e) {
        rows.push({ ...p, count:0, fields:[], error:e instanceof Error ? e.message : "Preview failed." });
      }
    }
    batchPreview.value = rows;
  });
  progress.value = "";
}
async function provisionBatch() {
  await run(async () => {
    if (!batchReady.value || !batchConsent.value || (hasPlaces.value && !placesConsent.value)) return;
    const plan = [...batchPreview.value];
    let completed = 0;
    try {
      for (const p of plan) {
        progress.value = "Creating " + (completed + 1) + " of " + plan.length + ": " + p.title + "…";
        state.value = await post<State>("/provision", {kind:p.kind,from:p.from,to:p.to,rollingDays:p.rollingDays,
          automatic:autoSync.value,consent:true,sensitiveConsent:sensitive(p.kind) && placesConsent.value});
        completed++;
        if (completed < plan.length) await new Promise(resolve => setTimeout(resolve, 400));
      }
      message.value = completed + " projections created." + (autoSync.value ? " Initial sync is queued; it continues in the background." : " Use Sync next batch to export records.");
      setupOpen.value = false;
    } catch (e) {
      throw new Error("Setup stopped after " + completed + " of " + plan.length + ". " + (e instanceof Error ? e.message : "Request failed.") + " Review the projection list before previewing the remaining sources.");
    } finally { resetPreview(); progress.value = ""; }
  });
}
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
async function disconnect(){if(!window.confirm("Disconnect? Existing Notion copies remain and must be removed in Notion."))return;
  await run(async()=>{state.value=await apiJson<State>("/notion-adapter/connect",{method:"DELETE"});preview.value=null;setupOpen.value=false;guidePage.value=null;guideWarning.value="";resetPreview();});}
async function inspect(){await run(async()=>{preview.value=await post<{count:number;fields:string[]}>("/preview",{kind:kind.value,from:from.value,to:to.value});});}
async function provision(){await run(async()=>{state.value=await post<State>("/provision",{kind:kind.value,from:from.value,to:to.value,consent:exportConsent.value,sensitiveConsent:sensitiveConsent.value});preview.value=null;exportConsent.value=false;});}
async function sync(value:string){await run(async()=>{const r=await post<{changed:number;remaining:number}>("/sync",{kind:value});message.value=r.changed+" changes sent. "+r.remaining+" remaining.";await load();});}
async function automatic(p:Projection){await run(async()=>{state.value=await post<State>("/automatic",{kind:p.kind,enabled:!p.automatic});});}
async function commandToggle(){await run(async()=>{state.value=await post<State>("/commands",{enabled:!state.value?.commands.enabled,consent:commandConsent.value});});}
async function rotate(){await run(async()=>{try{state.value=await post<State>("/rotate",{token:token.value});}finally{token.value="";}});}
async function repair(p:Projection){if(!window.confirm("Reconcile managed remote identity?"))return;await run(async()=>{state.value=await post<State>("/repair",{kind:p.kind,confirm:true,databaseId:repairDatabase.value,sourceId:repairSource.value});});}
async function cleanup(p:Projection){if(!window.confirm("Archive the managed Notion copies? Canonical records are unchanged."))return;await run(async()=>{const r=await post<{remaining:number}>("/cleanup",{kind:p.kind,confirm:true});message.value=r.remaining+" remaining.";await load();});}
async function range(p:Projection,rolling:boolean){if(!window.confirm(sensitive(p.kind)
    ? "Authorize this new export range for private location coverage, including named zones for the zone projection? Managed copies outside the new range will be archived."
    : "Change export coverage? Managed copies outside the new range will be archived."))return;await run(async()=>{state.value=await post<State>("/range",{kind:p.kind,from:rolling?p.from:from.value,to:rolling?p.to:to.value,rollingDays:rolling?rollingDays.value:null,consent:true,sensitiveConsent:sensitive(p.kind)});});}
async function repairCommands(){if(!window.confirm("Recover the dedicated command inbox?"))return;await run(async()=>{state.value=await post<State>("/commands/repair",{confirm:true,databaseId:repairDatabase.value,sourceId:repairSource.value});});}
onMounted(()=>{void run(load);});
</script>
<template>
  <section class="dashboard-panel dashboard-inset notion-settings">
    <div class="notion-header">
      <div><h2>Notion adapter</h2><p>Keep selected tracker data available in Notion. PostgreSQL remains authoritative.</p></div>
      <span v-if="state?.connected" class="notion-status" :class="{ paused: !state.enabled }">{{ state.enabled ? "Connected" : "Paused" }}</span>
    </div>
    <p v-if="error" class="inline-notice" data-tone="error" role="alert">{{error}}</p>
    <p v-if="message" class="inline-notice" role="status">{{message}}</p>
    <p v-if="progress" class="inline-notice" role="status" aria-live="polite">{{progress}}</p>
    <p v-if="!state">Loading…</p>
    <p v-else-if="!state.enabled">Notion export is not enabled on this server.</p>
    <template v-else-if="!state.connected">
      <form @submit.prevent="connect">
        <p><label>Integration token <input v-model="token" type="password" autocomplete="off" required /></label></p>
        <p><label>Dedicated parent page ID <input v-model="parentId" required /></label></p>
        <p><label class="check"><input v-model="consent" type="checkbox" required /> I authorize this connection to Notion. Exports are selected separately.</label></p>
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
      <div class="notion-section-head">
        <div><h3>Projections</h3><p>{{ state.projections.length }} configured · {{ state.projections.filter(p => p.automatic).length }} automatic</p></div>
        <button v-if="available.length && !setupOpen" class="dashboard-primary" type="button" :disabled="busy" @click="openSetup">Set up projections</button>
      </div>
      <div v-if="setupOpen" class="notion-setup">
        <div class="notion-section-head">
          <div><h3>Set up projections</h3><p>Choose sources, preview their fields and record counts, then create them together.</p></div>
          <button type="button" :disabled="busy" @click="setupOpen=false;resetPreview()">Close</button>
        </div>
        <div class="actions">
          <button type="button" :disabled="busy" @click="chooseAll(true)">Select recommended</button>
          <button type="button" :disabled="busy" @click="chooseAll(false)">Clear selection</button>
        </div>
        <div class="notion-options">
          <div v-for="p in choices.filter(p => available.some(a => a.kind === p.kind))" :key="p.kind" class="notion-choice">
            <label class="check notion-choice-label"><input v-model="p.selected" type="checkbox" :disabled="busy" @change="resetPreview()" /> <span>{{p.title}}</span></label>
            <span v-if="p.all" class="notion-muted">All eligible records</span>
            <label v-else class="notion-days">Days <input v-model.number="p.days" type="number" min="1" :max="maxDays(p.kind)" :aria-label="p.title + ' days'" :disabled="busy || !p.selected" @input="resetPreview()" /></label>
          </div>
        </div>
        <label class="check"><input v-model="autoSync" type="checkbox" :disabled="busy" /> Enable automatic sync and queue initial export</label>
        <label class="check"><input v-model="rolling" type="checkbox" :disabled="busy" @change="resetPreview()" /> Keep date-based projections on rolling windows</label>
        <p v-if="rolling" class="notion-muted">Managed copies outside rolling windows are archived in Notion. Canonical records are unchanged.</p>
        <button type="button" class="dashboard-primary" :disabled="busy || !selected.length" @click="previewBatch">Preview selected ({{selected.length}})</button>
        <div v-if="batchPreview.length" class="notion-preview">
          <h3>Export preview</h3>
          <div v-for="p in batchPreview" :key="p.kind" class="notion-preview-row">
            <strong>{{p.title}}</strong>
            <p v-if="p.error" class="inline-notice" data-tone="error">{{p.error}}</p>
            <template v-else><p>{{p.count}} records · {{allKinds.has(p.kind) ? "All eligible records" : p.from + " – " + p.to}}</p><details><summary>Exported fields</summary><p>{{p.fields.join(", ")}}</p></details></template>
          </div>
          <label class="check"><input v-model="batchConsent" type="checkbox" :disabled="busy" /> I authorize these copies in the connected Notion workspace.</label>
          <label v-if="hasPlaces" class="check"><input v-model="placesConsent" type="checkbox" :disabled="busy" /> I separately authorize exporting private location coverage, including named zones for the zone projection.</label>
          <button type="button" class="dashboard-primary" :disabled="busy || !batchReady || !batchConsent || (hasPlaces && !placesConsent)" @click="provisionBatch">Create {{selected.length}} projections</button>
        </div>
      </div>
      <details class="settings-disclosure notion-advanced">
      <summary>Custom date range and single projection</summary>
      <form @submit.prevent="inspect">
        <p><label>Projection <select v-model="kind" required @change="preview=null;exportConsent=false;sensitiveConsent=false"><option value="">Select</option><option v-for="p in state.available.filter(p=>!state?.projections.some(q=>q.kind===p.kind))" :key="p.kind" :value="p.kind">{{p.title}}</option></select></label></p>
        <p><label>From <DatePicker v-model="from" label="From" required @update:model-value="preview=null;exportConsent=false;sensitiveConsent=false" /></label></p>
        <p><label>To <DatePicker v-model="to" label="To" required @update:model-value="preview=null;exportConsent=false;sensitiveConsent=false" /></label></p>
        <button :disabled="busy || !kind" type="submit">Preview fields and count</button>
      </form>
      <div v-if="preview">
        <p>{{preview.count}} records · {{preview.fields.join(", ")}}</p>
        <p>Food catalog, goals, milestones and training plan include all eligible records regardless of dates.</p>
        <p><label class="check"><input v-model="exportConsent" type="checkbox" /> Create a dedicated Notion data source for this data.</label></p>
        <p v-if="sensitive(kind)"><label class="check"><input v-model="sensitiveConsent" type="checkbox"/> I separately authorize exporting private location coverage, including named zones for the zone projection.</label></p>
        <button :disabled="busy || !exportConsent || (sensitive(kind) && !sensitiveConsent)" type="button" @click="provision">Provision</button>
      </div>
      </details>
      <div v-for="p in state.projections" :key="p.kind" class="notion-projection">
        <div class="notion-section-head"><h3>{{state.available.find(a => a.kind === p.kind)?.title || p.kind.replaceAll("_"," ")}}</h3><span class="notion-muted">{{p.provisionPending ? "Review required" : p.cleanupPending ? "Cleanup pending" : p.automatic ? "Automatic" : "Manual"}}</span></div>
        <p>{{allKinds.has(p.kind) ? "All eligible records" : p.rollingDays ? "Rolling " + p.rollingDays + " days" : p.from + " – " + p.to}} · {{p.lastSuccess ? "Last synced " + new Date(p.lastSuccess).toLocaleString() : "Not fully synced"}}</p>
        <p v-if="p.lastError">{{p.lastError}}</p>
        <p v-if="p.provisionPending">Provisioning outcome unknown. Review the destination before reconnecting.</p>
        <div class="actions"><button v-if="p.ready && !p.cleanupPending" :disabled="busy" type="button" @click="sync(p.kind)">Sync next batch</button>
        <button v-if="p.ready && !p.cleanupPending" :disabled="busy" type="button" @click="automatic(p)">{{p.automatic?"Pause automatic sync":"Enable automatic sync"}}</button>
        </div><details class="settings-disclosure"><summary>Manage projection</summary><div class="notion-management">
        <template v-if="p.provisionPending"><p><label>Existing database ID <input v-model="repairDatabase"/></label></p><p><label>Existing source ID <input v-model="repairSource"/></label></p></template>
        <button :disabled="busy" type="button" @click="repair(p)">Repair</button>
        <button v-if="p.ready" :disabled="busy" type="button" @click="cleanup(p)">Remove remote copies (next batch)</button>
        <template v-if="p.ready && !p.cleanupPending"><p><label>Rolling days <input v-model.number="rollingDays" type="number" min="1" :max="maxDays(p.kind)"/></label></p><button :disabled="busy" type="button" @click="range(p,true)">Use rolling range</button><button :disabled="busy || !from || !to" type="button" @click="range(p,false)">Use dates entered above</button></template>
        </div></details>
      </div>
      <details class="settings-disclosure notion-advanced"><summary>Rotate integration token</summary><form @submit.prevent="rotate"><input v-model="token" type="password" autocomplete="off" required aria-label="New integration token"/><button :disabled="busy" type="submit">Rotate token</button></form></details>
      <template v-if="state.commandsAvailable">
        <h3>Command Inbox</h3><p>Anyone with edit access to the inbox can submit permitted commands as this account. Use a private page. Only explicit submitted JSON commands are processed.</p>
        <p v-if="state.commands.error" role="alert">{{state.commands.error}}</p><template v-if="state.commands.pending"><p><label>Inbox database ID <input v-model="repairDatabase"/></label></p><p><label>Inbox source ID <input v-model="repairSource"/></label></p><button :disabled="busy" type="button" @click="repairCommands">Repair inbox</button></template>
        <p v-if="!state.commands.enabled"><label class="check"><input v-model="commandConsent" type="checkbox"/> I authorize writes from this private inbox.</label></p>
        <button :disabled="busy || (!state.commands.enabled && !commandConsent)" type="button" @click="commandToggle">{{state.commands.enabled?"Disable commands":"Enable commands"}}</button>
      </template>
    </template>
    <div v-if="state?.connected" class="notion-footer">
      <p>Disconnecting stops sync and removes the local connection. Existing Notion copies remain.</p>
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
.notion-setup, .notion-projection { display: grid; gap: 12px; border: 1px solid var(--line); border-radius: var(--control-radius); padding: 14px; background: var(--bg); min-width: 0; }
.notion-options { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,280px),1fr)); gap: 8px; }
.notion-choice { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px; border: 1px solid var(--line); border-radius: var(--control-radius); min-width: 0; }
.notion-choice-label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.notion-days { display: flex; align-items: center; gap: 5px; }
.notion-days input { width: 72px; }
.notion-muted { color: var(--muted); font-size: .8rem; }
.notion-preview, .notion-management { display: grid; gap: 12px; min-width: 0; }
.notion-preview-row { border-top: 1px solid var(--line); padding-top: 10px; display: grid; gap: 4px; }
.notion-preview-row summary, .notion-advanced summary { cursor: pointer; color: var(--muted); font-size: .85rem; }
.notion-advanced, .notion-footer { border-top: 1px solid var(--line); padding-top: 12px; }
.notion-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.notion-footer p { flex: 1 1 220px; }
.notion-settings form { max-width: 100%; }
.notion-settings form > p { display: grid; gap: 6px; }
.notion-settings form > p > label:not(.check) { display: grid; gap: 6px; }
.notion-settings :where(details > summary) { margin-bottom: 8px; }
@media (max-width: 480px) { .notion-setup, .notion-projection { padding: 10px; } }
</style>
