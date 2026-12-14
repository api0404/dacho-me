<script setup lang="ts">
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import DatePicker from "../../shared/DatePicker.vue";
import TimePicker from "../../shared/TimePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
type Session={id:string;sport:string;day:string;durationSeconds:number|null;durationKind:string;title:string;location:string;notes:string;origin:string;rpe:number|null;sourceCount:number;reviewRequired:boolean};
type Page={items:Session[];nextOffset:number|null};
type Status={state:string;connected:boolean;running:boolean;lastSuccess?:string};
type Preview={records:number;graphs:number;duplicateProfiles:number;possibleDuplicateGroups:number};
type Graph={minY?:number;maxY?:number;graphData:{x:number;y:number;time?:string;lift?:string}[]};
type SkiRecord={id:string;summary:{verticalMeters?:number;slopeDistance?:number;liftCount?:number};graph?:Graph|null};
const base="/training/sports";
const sessions=ref<Session[]>([]),nextOffset=ref<number|null>(null),status=ref<Status>();
const busy=ref(false),error=ref(""),notice=ref("");
const sport=ref("Bouldering"),day=ref(new Date().toLocaleDateString("en-CA")),minutes=ref(""),rpe=ref(""),notes=ref(""),location=ref("");
const start=ref(""),end=ref("");
const requestId=ref(crypto.randomUUID());
const file=ref<unknown>(),preview=ref<Preview>(),email=ref(""),code=ref(""),codeSent=ref(false),token=ref("");
const season=ref(new Date().getFullYear()-(new Date().getMonth()<9?1:0));
const details=ref<Record<string,SkiRecord[]>>({});
const n=(x:number|undefined)=>x===undefined?"—":new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(x);
const duration=(x:number|null)=>x===null?"Unknown duration":Math.floor(x/3600)+"h "+Math.floor(x%3600/60)+"m";
async function load(offset=0){
  const data=await apiJson<Page>(base+"?offset="+offset,{cache:"no-store"});
  sessions.value=offset?[...sessions.value,...data.items]:data.items;
  nextOffset.value=data.nextOffset;
}
async function loadStatus(){status.value=(await apiJson<{skiline:Status}>(base+"/providers",{cache:"no-store"})).skiline;}
async function act(action:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;error.value="";notice.value="";
  try{await action();}catch(e){error.value=e instanceof Error?e.message:"Could not complete the action.";}finally{busy.value=false;}
}
const refresh=()=>act(async()=>{await Promise.all([load(),loadStatus()]);});
onMounted(()=>{void refresh();});
async function save(){
  await act(async()=>{
    const interval=start.value&&end.value?{startedAt:new Date(day.value+"T"+start.value).toISOString(),completedAt:new Date(day.value+"T"+end.value).toISOString(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone}:{};
    if(Boolean(start.value)!==Boolean(end.value))throw Error("Enter both start and end.");
    await apiJson(base,{method:"POST",body:JSON.stringify({requestId:requestId.value,sport:sport.value,day:day.value,...interval,...(minutes.value&&!start.value?{durationSeconds:Number(minutes.value)*60}:{}),...(rpe.value?{rpe:Number(rpe.value)}:{}),notes:notes.value,location:location.value})});
    requestId.value=crypto.randomUUID();minutes.value="";rpe.value="";notes.value="";location.value="";start.value="";end.value="";
    notice.value="Activity saved.";await load();
  });
}
async function chooseFile(event:Event){
  const input=(event.target as HTMLInputElement).files?.[0];file.value=undefined;preview.value=undefined;
  if(!input)return;
  await act(async()=>{
    if(input.size>8*1024*1024)throw Error("File is too large.");
    const parsed:unknown=JSON.parse(await input.text());
    preview.value=await apiJson<Preview>(base+"/skiline/preview",{method:"POST",body:JSON.stringify(parsed)});
    file.value=parsed;
  });
}
async function importFile(){
  await act(async()=>{
    const result=await apiJson<{added:number;updated:number;unchanged:number}>(base+"/skiline/import",{method:"POST",body:JSON.stringify(file.value)});
    notice.value=result.added+" added · "+result.updated+" updated · "+result.unchanged+" unchanged";file.value=undefined;preview.value=undefined;details.value={};await load();
  });
}
async function sendCode(){await act(async()=>{await apiJson(base+"/skiline/request-code",{method:"POST",body:JSON.stringify({email:email.value})});codeSent.value=true;notice.value="Check your email."});}
async function verify(){await act(async()=>{const value=code.value;code.value="";await apiJson(base+"/skiline/verify-code",{method:"POST",body:JSON.stringify({email:email.value,code:value})});codeSent.value=false;email.value="";await loadStatus();});}
async function connectToken(){await act(async()=>{const value=token.value;token.value="";await apiJson(base+"/skiline/connection",{method:"PUT",body:JSON.stringify({token:value})});await loadStatus();});}
async function sync(){await act(async()=>{const result=await apiJson<{added:number;updated:number;graphs:number;records:number}>(base+"/skiline/sync",{method:"POST",body:JSON.stringify({season:season.value})});notice.value=result.added+" added · "+result.updated+" updated · "+result.graphs+"/"+result.records+" graphs fetched";details.value={};await Promise.all([load(),loadStatus()]);});}
async function disconnect(){if(!confirm("Disconnect Skiline? Imported records remain."))return;await act(async()=>{await apiJson(base+"/skiline/connection",{method:"DELETE"});await loadStatus();});}
async function remove(s:Session){if(!confirm("Delete this manual activity?"))return;await act(async()=>{await apiJson(base+"/"+s.id,{method:"DELETE"});await load();});}
async function show(s:Session){if(details.value[s.id]){delete details.value[s.id];return;}await act(async()=>{details.value[s.id]=(await apiJson<{records:SkiRecord[]}>(base+"/skiline/"+s.id)).records;});}
function profile(g:Graph){
  if(g.graphData.length<2||g.minY===undefined||g.maxY===undefined||g.maxY<=g.minY)return "";
  const first=g.graphData[0].x,last=g.graphData.at(-1)!.x;
  if(last<=first||g.graphData.some((p,i)=>p.y<0||p.y>1000||i>0&&p.x<g.graphData[i-1].x))return "";
  return g.graphData.map(p=>((p.x-first)/(last-first)*300)+","+(p.y/1000*100)).join(" ");
}
</script>
<template>
  <div class="dashboard-stack">
    <InlineNotice v-if="error" tone="error">{{ error }} <button type="button" @click="refresh">Refresh</button></InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
    <section class="dashboard-panel dashboard-inset">
      <h2>Record activity</h2>
      <form class="sport-form" @submit.prevent="save">
        <label>Sport<input v-model="sport" list="sport-types" required maxlength="80" /></label>
        <datalist id="sport-types"><option>Bouldering</option><option>Table tennis</option><option>Volleyball</option><option>Alpine skiing</option><option>Hiking</option><option>Swimming</option></datalist>
        <label>Date<DatePicker v-model="day" label="Activity date" required /></label>
        <label>Start (optional)<TimePicker v-model="start" label="Activity start" /></label>
        <label>End (optional)<TimePicker v-model="end" label="Activity end" /></label>
        <label>Duration (minutes, optional)<input v-model="minutes" type="number" min="1" max="1440" step="1" :disabled="!!start&&!!end" /></label>
        <label>Session effort (0–10, optional)<input v-model="rpe" type="number" min="0" max="10" /></label>
        <label>Location<input v-model="location" maxlength="160" /></label>
        <label>Notes<textarea v-model="notes" maxlength="4000" rows="2" /></label>
        <button class="dashboard-primary" :disabled="busy">Save activity</button>
      </form>
    </section>
    <section class="dashboard-panel dashboard-inset">
      <h2>Skiline</h2>
      <p class="muted">Import ski-pass records without continuous GPS tracking. Distances and profiles are provider estimates.</p>
      <p v-if="status">Connection: {{ status.state.replaceAll('_',' ') }}<template v-if="status.lastSuccess"> · {{ new Date(status.lastSuccess).toLocaleString() }}</template></p>
      <details>
        <summary>Connect or reconnect</summary>
        <form class="sport-form" @submit.prevent="sendCode">
          <label>Skiline email<input v-model="email" type="email" required autocomplete="off" /></label><button :disabled="busy">Send email code</button>
        </form>
        <form v-if="codeSent" class="sport-form" @submit.prevent="verify"><label>Five-digit code<input v-model="code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="one-time-code" required /></label><button :disabled="busy">Connect</button></form>
        <details><summary>Import an existing session token</summary><form class="sport-form" @submit.prevent="connectToken"><label>MySkiline token<input v-model="token" type="password" maxlength="16384" autocomplete="off" required /></label><button :disabled="busy">Connect token</button></form></details>
      </details>
      <form v-if="status?.connected" class="sport-form" @submit.prevent="sync">
        <label>Season starting year<input v-model.number="season" type="number" min="2009" :max="new Date().getFullYear()" required /></label>
        <button :disabled="busy||status.running">Sync season</button><button type="button" :disabled="busy||status.running" @click="disconnect">Disconnect</button>
      </form>
      <details>
        <summary>Import history JSON</summary>
        <label>Skiline export<input type="file" accept=".json,application/json" :disabled="busy" @change="chooseFile" /></label>
        <div v-if="preview">
          <p>{{ preview.records }} records · {{ preview.graphs }} profiles · {{ preview.duplicateProfiles }} exact duplicate profiles · {{ preview.possibleDuplicateGroups }} same-date/resort groups</p>
          <button :disabled="busy" @click="importFile">Import records</button>
        </div>
      </details>
    </section>
    <section class="dashboard-panel dashboard-inset">
      <h2>Sessions</h2>
      <p v-if="!sessions.length" class="muted">No sessions recorded.</p>
      <article v-for="s in sessions" :key="s.origin+':'+s.id" class="sport-session">
        <strong>{{ s.sport }}<template v-if="s.location"> · {{ s.location }}</template></strong>
        <p>{{ s.day }} · {{ duration(s.durationSeconds) }} · {{ s.origin }}<template v-if="s.rpe!==null"> · RPE {{ s.rpe }}</template></p>
        <p v-if="s.notes">{{ s.notes }}</p>
        <p v-if="s.reviewRequired" class="muted">Possible overlapping ski records at this resort. Review before totaling.</p>
        <a v-if="s.origin==='training'" :href="'/training?session='+encodeURIComponent(s.id)+'#sessions'">Workout details</a>
        <button v-if="s.origin==='manual'" type="button" :disabled="busy" @click="remove(s)">Delete</button>
        <button v-if="s.origin==='skiline'" type="button" :disabled="busy" @click="show(s)">{{ details[s.id]?'Hide ski records':'View ski records' }} ({{ s.sourceCount }})</button>
        <div v-for="record in details[s.id]??[]" :key="record.id">
          <p>{{ n(record.summary.verticalMeters) }} m vertical · {{ n(record.summary.slopeDistance===undefined?undefined:record.summary.slopeDistance/1000) }} km estimated · {{ n(record.summary.liftCount) }} lifts</p>
          <svg v-if="record.graph&&profile(record.graph)" viewBox="0 0 300 100" role="img" aria-label="Modelled Skiline altitude profile" class="ski-profile"><polyline :points="profile(record.graph)" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" /></svg>
          <p v-if="record.graph" class="muted">Modelled profile · {{ record.graph.graphData.length }} source points</p>
        </div>
      </article>
      <button v-if="nextOffset!==null" :disabled="busy" @click="act(()=>load(nextOffset!))">Load more</button>
    </section>
  </div>
</template>
<style scoped>
.sport-form {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:.75rem;align-items:end;margin-block:.75rem}
.sport-form label {display:grid;gap:.25rem;min-width:0}
.sport-form input,.sport-form textarea {width:100%;min-width:0}
.sport-session {padding-block:1rem;border-top:1px solid var(--border, #8883)}
.sport-session p {margin-block:.4rem}
.ski-profile {width:100%;max-height:160px;color:var(--text, currentColor)}
</style>
