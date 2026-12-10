<script setup lang="ts">
import { computed, onActivated, onMounted, onUnmounted, ref, watch } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import DatePicker from "../../shared/DatePicker.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import { appUser,appGrants,loadAccess } from "../../shared/mobile/access";
import { signInUrl } from "../../shared/session";
import { locationUrl } from "../../shared/navigation";
type Device={id:string;label:string;browserEnabled:boolean;createdAt:string;revokedAt:string|null;lastContactAt:string|null;lastSuccessAt:string|null;agentVersion:string|null;sourceVersion:string|null};
type Settings={timezone:string;retentionDays:number};
type Rule={kind:"app"|"domain"|"domain_suffix";pattern:string;category:string};
type Config={settings:Settings;devices:Device[];rules:Rule[]};
type Ranked={name:string;milliseconds:number};
type Day={day:string;start:number;end:number;calendarEnd:number;unique:number;deviceTime:number;afk:number;unknown:number;sessions:number;switches:number};
type Span={device:string;start:number;end:number;state:"active"|"afk"|"unknown";app:string|null;domain:string|null};
type Report=Day&{from:string;to:string;timezone:string;apps:Ranked[];domains:Ranked[];categories:Ranked[];daily:Day[];lanes:Span[];lanesTruncated:boolean;hasObservations:boolean;deviceStats:{id:string;label:string;active:number;afk:number;ambiguous:number;unobserved:number;coverage:number}[]};
const config=ref<Config>(),report=ref<Report>(),busy=ref(false),loading=ref(false),error=ref(""),notice=ref("");
const access=ref(false),tab=ref<"overview"|"devices">("overview");
const zone=ref("Europe/Vienna"),retention=ref(365),device=ref(""),period=ref<"day"|"week">("day");
const nowDay=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:zone.value,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const selectedDay=ref(nowDay());
const shift=(day:string,n:number)=>new Date(Date.parse(day+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
const from=computed(()=>period.value==="week"?shift(selectedDay.value,-6):selectedDay.value);
const query=computed(()=>new URLSearchParams({from:from.value,to:selectedDay.value,...(device.value?{device:device.value}:{})}).toString());
const exportHref=computed(()=>"/api/digital-activity/export?"+new URLSearchParams({from:from.value,to:selectedDay.value}));
const ruleDraft=ref<Rule[]>([]);
const pairCode = ref("");
const pairRequest = ref<{browserEnabled: boolean}>();
const pairLabel = ref(""), pairConsent = ref(false);
const downloadHref = "/api/digital-activity/download";
const issued=ref<{id:string;token:string}>(),selectedSpan=ref<Span>();
let requestVersion=0,controller:AbortController|undefined;
const visibleDevices=computed(()=>config.value?.devices.filter(d=>!device.value||d.id===device.value)??[]);
const lanes=computed(()=>visibleDevices.value.map(d=>({device:d,spans:report.value?.lanes.filter(s=>s.device===d.id)??[]})));
const duration=(ms:number)=>{const minutes=Math.round(ms/60000);return minutes>=60?Math.floor(minutes/60)+" h "+(minutes%60)+" min":minutes+" min";};
const date=(v:string|null)=>v?new Date(v).toLocaleString(undefined,{dateStyle:"short",timeStyle:"short"}):"Never";
const clock=(value:number)=>new Intl.DateTimeFormat(undefined,{timeZone:zone.value,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(value);
const spanLabel=(s:Span)=>[clock(s.start)+"–"+clock(s.end),s.state,s.app,s.domain].filter(Boolean).join(" · ");
const percent=(n:number,d:number)=>d>0?Math.max(0,Math.min(100,n/d*100)):0;
function position(s:Span) {const r=report.value;if(!r)return {};const full=r.calendarEnd-r.start||1;return {left:percent(s.start-r.start,full)+"%",width:percent(s.end-s.start,full)+"%"};}
async function loadConfig(){
  const data=await apiJson<Config>("/digital-activity/config",{cache:"no-store"});
  config.value=data;zone.value=data.settings.timezone;retention.value=data.settings.retentionDays;ruleDraft.value=(data.rules??[]).map(r=>({...r}));
}
async function loadReport(){
  if(!access.value||!config.value)return;
  controller?.abort();controller=new AbortController();const version=++requestVersion;
  loading.value=true;error.value="";selectedSpan.value=undefined;report.value=undefined;
  try {const data=await apiJson<Report>("/digital-activity/overview?"+query.value,{cache:"no-store",signal:controller.signal});if(version===requestVersion)report.value=data;}
  catch(e){if(version===requestVersion)error.value=e instanceof Error?e.message:"Could not load activity.";}
  finally{if(version===requestVersion)loading.value=false;}
}
async function initialize(){
  try{await loadAccess();if(!appUser.value){location.replace(signInUrl(true));return;}
    access.value=appUser.value.role==="admin"||appGrants.value?.digital_activity===true;
    if(!access.value)return;
    await loadConfig();selectedDay.value=nowDay();await loadPairing();await loadReport();
  }catch(e){error.value=e instanceof Error?e.message:"Could not open Digital Activity.";}
}
async function action(work:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value="";notice.value="";
  try{await work();}catch(e){error.value=e instanceof Error?e.message:"Request failed.";}finally{busy.value=false;}}
async function loadPairing() {
  const match = /^#pair:([A-Za-z0-9_-]{43})$/.exec(location.hash);
  if (!match) return;
  pairCode.value = match[1];
  pairConsent.value = false;
  pairRequest.value = undefined;
  tab.value = "devices";
  try {
    pairRequest.value = await apiJson("/digital-activity/pairing/details", {
      method: "POST", body: JSON.stringify({ code: match[1] }),
    });
  } catch (e) {
    notice.value = e instanceof Error ? e.message : "Could not load the pairing request.";
  }
}
function closePairing() {
  pairCode.value = "";
  pairRequest.value = undefined;
  pairConsent.value = false;
  pairLabel.value = "";
  history.replaceState(history.state, "", location.pathname + location.search);
}
async function approvePairing() {
  await action(async () => {
    await apiJson("/digital-activity/pairing/approve", {
      method: "POST", body: JSON.stringify({ code: pairCode.value, label: pairLabel.value, consent: pairConsent.value }),
    });
    closePairing();
    await loadConfig();
    notice.value = "Device paired. Return to the Windows client to finish setup.";
  });
}
async function rotate(d:Device){if(!confirm("Pause the bridge first. Replace this credential using Rotate token in the Windows client, then resume. If local revision state is lost, create a new device instead."))return;
  await action(async()=>{issued.value=await apiJson("/digital-activity/devices/"+d.id+"/rotate",{method:"POST"});await loadConfig();});}
async function revoke(d:Device){if(!confirm("Revoke this device? Existing history is retained."))return;
  await action(async()=>{await apiJson("/digital-activity/devices/"+d.id,{method:"DELETE"});await loadConfig();notice.value="Device revoked.";});}
async function browserPolicy(d:Device){if(!d.browserEnabled&&!confirm("Allow public hostname uploads from this device? The local bridge must also opt in."))return;
  await action(async()=>{await apiJson("/digital-activity/devices/"+d.id+"/privacy",{method:"PUT",body:JSON.stringify({browserEnabled:!d.browserEnabled})});await loadConfig();notice.value="Browser policy saved; existing history is unchanged.";});}
function addRule(){if(ruleDraft.value.length<100)ruleDraft.value.push({kind:"app",pattern:"",category:""});}
function moveRule(i:number,step:number){const j=i+step;if(j<0||j>=ruleDraft.value.length)return;const next=[...ruleDraft.value];[next[i],next[j]]=[next[j],next[i]];ruleDraft.value=next;}
async function saveRules(){await action(async()=>{await apiJson("/digital-activity/rules",{method:"PUT",body:JSON.stringify(ruleDraft.value)});await loadConfig();await loadReport();notice.value="Category rules saved.";});}
async function save(){await action(async()=>{
  if(retention.value<(config.value?.settings.retentionDays??365)&&!confirm("Shorten retention and permanently delete older remote history?"))return;
  await apiJson("/digital-activity/settings",{method:"PUT",body:JSON.stringify({timezone:zone.value,retentionDays:retention.value})});await loadConfig();selectedDay.value=nowDay();await loadReport();notice.value="Settings saved.";
});}
async function erase(){if(!confirm("Permanently delete remote activity for all devices in the selected date range? Intersecting UTC-hour partitions are removed, and future retries of those hours are rejected. Local ActivityWatch data remains."))return;
  await action(async()=>{await apiJson("/digital-activity/history",{method:"DELETE",body:JSON.stringify({from:from.value,to:selectedDay.value,confirm:true})});await loadReport();notice.value="Remote history deleted.";});}
async function copy(){if(!issued.value)return;try{await navigator.clipboard.writeText(issued.value.token);notice.value="Token copied.";}catch{notice.value="Select and copy the token manually.";}}
watch([selectedDay,period,device],()=>{if(config.value)void loadReport();});
watch(locationUrl, () => {
  if (locationUrl.value.searchParams.get("view") !== "digital-activity") {
    issued.value = undefined;
    requestVersion++;
    controller?.abort();
  } else if (config.value && locationUrl.value.hash && locationUrl.value.hash !== "#pair:" + pairCode.value) {
    void loadPairing();
  }
});
onMounted(initialize);onActivated(()=>{if(config.value&&locationUrl.value.searchParams.get("view")==="digital-activity")void loadReport();});onUnmounted(()=>{requestVersion++;controller?.abort();issued.value=undefined;});
</script>
<template>
  <main class="digital-page page-grid site-frame dashboard-page">
    <PageHeader title="Digital Activity"/>
    <div class="page-body dashboard-stack">
      <p v-if="error" role="alert" class="inline-notice" data-tone="error">{{error}} <button type="button" @click="initialize">Retry</button></p>
      <p v-if="notice" role="status" class="inline-notice">{{notice}}</p>
      <p v-if="!access && !error">Digital Activity is available to enabled accounts only.</p>
      <LoadingSkeleton v-else-if="!config && !error" :count="3" label="Loading Digital Activity…"/>
      <template v-if="config && access">
        <section v-if="pairCode" class="dashboard-panel dashboard-inset">
          <h2>Pair Windows client</h2>
          <form v-if="pairRequest" class="digital-form" @submit.prevent="approvePairing">
            <p>Check that <strong class="pair-code">{{ pairCode.slice(-8) }}</strong> matches the code on your Windows client. Only approve a client you started on your own computer.</p>
            <p>Uploads: applications and AFK status{{ pairRequest.browserEnabled ? ", plus eligible browser hostnames." : "." }}</p>
            <label>Device name<input v-model.trim="pairLabel" maxlength="80" placeholder="Desktop" required></label>
            <label class="check"><input v-model="pairConsent" type="checkbox" required>The code matches and I authorize these uploads.</label>
            <div class="actions">
              <button type="submit" :disabled="busy || !pairConsent || !pairLabel">Pair this device</button>
              <button type="button" :disabled="busy" @click="closePairing">Cancel</button>
            </div>
          </form>
          <button v-else type="button" @click="closePairing">Close pairing</button>
        </section>
        <a v-if="!pairCode" class="digital-download" :href="downloadHref" download="DachoActivitySetup.exe">Download Client for this Device</a>
        <nav class="digital-tabs" aria-label="Digital Activity views">
          <button type="button" :aria-pressed="tab==='overview'" @click="tab='overview'">Overview</button>
          <button type="button" :aria-pressed="tab==='devices'" @click="tab='devices'">Devices &amp; settings</button>
        </nav>
        <template v-if="tab==='overview'">
          <PageToolbar title="Activity overview">
            <select v-model="period" aria-label="Activity period"><option value="day">Day</option><option value="week">7 days</option></select>
            <DatePicker :model-value="selectedDay" :max="nowDay()" label="Activity date" toolbar @update:model-value="selectedDay=$event"/>
            <button type="button" :disabled="loading" @click="loadReport">Refresh</button>
          </PageToolbar>
          <label class="digital-device-filter">Device<select v-model="device"><option value="">All devices</option><option v-for="d in config.devices" :key="d.id" :value="d.id">{{d.label}}</option></select></label>
          <section v-if="!config.devices.length" class="dashboard-panel dashboard-inset"><h2>No enrolled devices</h2><p>Connect an ActivityWatch bridge on a computer to start collecting usage. No data is inferred before the first sync.</p><button @click="tab='devices'">Set up a device</button></section>
          <LoadingSkeleton v-else-if="loading" :count="3" label="Loading activity…"/>
          <template v-else-if="report">
            <section class="dashboard-panel dashboard-inset">
              <h2>{{period==='day'?'Daily':'Weekly'}} usage</h2>
              <p v-if="!report.hasObservations" class="muted">No observed intervals in this range. Usage is unknown, not zero.</p>
              <div v-else class="digital-metrics">
                <div><small>Unique active time</small><strong>{{duration(report.unique)}}</strong></div>
                <div><small>Total device time</small><strong>{{duration(report.deviceTime)}}</strong></div>
                <div><small>Observed AFK (device sum)</small><strong>{{duration(report.afk)}}</strong></div>
                <div><small>Ambiguous / unknown (device sum)</small><strong>{{duration(report.unknown)}}</strong></div>
                <div><small>Active stretches</small><strong>{{report.sessions}}</strong></div>
                <div><small>Context switches</small><strong>{{report.switches}}</strong></div>
              </div>
              <p class="muted">Active = foreground intersected with observed not-AFK time. Gaps without watcher evidence are unknown. Concurrent devices contribute only once to unique active time.</p>
            </section>
            <section v-if="period==='day'" class="dashboard-panel dashboard-inset">
              <h2>Device timeline</h2>
              <div class="digital-axis"><span>{{clock(report.start)}}</span><span>{{clock(report.start+(report.calendarEnd-report.start)/2)}}</span><span>{{clock(report.calendarEnd)}}</span></div>
              <div v-for="lane in lanes" :key="lane.device.id" class="digital-lane">
                <strong>{{lane.device.label}}</strong><div class="digital-track"><div class="digital-future" :style="{left:percent(report.end-report.start,report.calendarEnd-report.start)+'%'}" aria-hidden="true"></div>
                  <button v-for="(span,i) in lane.spans" :key="i" type="button" class="digital-segment" :data-state="span.state" :style="position(span)" :title="spanLabel(span)" :aria-label="spanLabel(span)" @click="selectedSpan=span"></button>
                </div>
                <small v-if="!lane.spans.length" class="muted">No observations</small>
              </div>
              <p class="muted">Active · AFK · ambiguous. Empty past track = unknown. Hatched track = future. {{report.timezone}}</p>
              <p v-if="report.lanesTruncated" role="status">Timeline display is capped; totals use the full bounded result.</p>
              <p v-if="selectedSpan" class="digital-detail">{{spanLabel(selectedSpan)}} · {{duration(selectedSpan.end-selectedSpan.start)}}</p>
            </section>
            <section v-else class="dashboard-panel dashboard-inset">
              <h2>Daily active time</h2>
              <div v-for="d in report.daily" :key="d.day" class="digital-ranking"><span>{{d.day}}</span><div class="digital-bar"><i :style="{width:percent(d.unique,d.calendarEnd-d.start)+'%'}"/></div><span>{{d.deviceTime||d.afk||d.unknown?duration(d.unique):'Unknown'}}</span></div>
            </section>
            <section class="dashboard-panel dashboard-inset">
              <h2>Device comparison &amp; coverage</h2>
              <p v-if="!report.deviceStats?.length" class="muted">No devices in this selection.</p>
              <div v-for="d in report.deviceStats" :key="d.id" class="digital-coverage">
                <strong>{{d.label}}</strong><div class="digital-bar"><i :style="{width:(d.coverage*100)+'%'}"/></div>
                <small>{{Math.round(d.coverage*100)}}% observed · {{duration(d.active)}} active · {{duration(d.afk)}} AFK · {{duration(d.ambiguous)}} ambiguous · {{duration(d.unobserved)}} unobserved</small>
              </div>
              <p class="muted">Coverage is relative to elapsed selected calendar time; time before enrollment and while the computer is off is unknown, not zero.</p>
            </section>
            <div class="digital-rankings">
              <section v-for="group in [{title:'Applications',items:report.apps},{title:'Browser domains',items:report.domains},{title:'Categories (inferred)',items:report.categories}]" :key="group.title" class="dashboard-panel dashboard-inset">
                <h2>{{group.title}}</h2>
                <p v-if="!group.items.length" class="muted">No confirmed active data.</p>
                <div v-for="item in group.items.slice(0,15)" :key="item.name" class="digital-ranking"><span>{{item.name}}</span><div class="digital-bar"><i :style="{width:percent(item.milliseconds,report.deviceTime)+'%'}"/></div><strong>{{duration(item.milliseconds)}}</strong></div>
                <small class="muted">Device-time denominator; domains enrich, not add to application time.</small>
              </section>
            </div>
            <div class="actions"><a :href="exportHref" download>Export selected range (all devices)</a><button type="button" class="danger" :disabled="busy" @click="erase">Delete selected range</button></div>
          </template>
        </template>
        <template v-else>
          <section class="dashboard-panel dashboard-inset">
            <h2>Connect a computer</h2><p>Install ActivityWatch, then use the Windows bridge to select local sources and review a sanitized preview before upload. Only app basenames, AFK state and optional non-private hostnames are transferred.</p>
          </section>
          <section class="dashboard-panel dashboard-inset">
            <h2>Devices</h2>
            <div v-if="issued" class="digital-issued"><strong>One-time replacement token</strong><p>Use Rotate token in the Windows client to apply it to the existing device.</p><input :value="issued.token" readonly aria-label="Device token" autocomplete="off" spellcheck="false"><div class="actions"><button @click="copy">Copy token</button><button @click="issued=undefined">Hide token</button></div></div><p v-if="!config.devices.length" class="muted">No devices enrolled.</p>
            <div v-for="d in config.devices" :key="d.id" class="digital-device">
              <div><strong>{{d.label}}</strong><small>{{d.revokedAt?'Revoked':d.lastSuccessAt?'Last sync · '+date(d.lastSuccessAt):'Awaiting first sync'}} · {{d.browserEnabled?'Domains allowed':'Apps only'}}</small><small>Last contact · {{date(d.lastContactAt)}}</small><small v-if="d.agentVersion">Bridge {{d.agentVersion}}<template v-if="d.sourceVersion"> · ActivityWatch {{d.sourceVersion}}</template></small></div>
              <div v-if="!d.revokedAt" class="actions"><button :disabled="busy" @click="browserPolicy(d)">{{d.browserEnabled?'Disable domains':'Allow domains'}}</button><button :disabled="busy" @click="rotate(d)">Rotate</button><button :disabled="busy" class="danger" @click="revoke(d)">Revoke</button></div>
            </div>
          </section>
          <section class="dashboard-panel dashboard-inset">
            <h2>Category rules</h2><p class="muted">First matching rule wins. Rules change inferred labels only; original sanitized events are unchanged.</p>
            <form class="digital-form digital-rules" @submit.prevent="saveRules">
              <div v-for="(rule,i) in ruleDraft" :key="i" class="digital-rule">
                <label>Match<select v-model="rule.kind"><option value="app">Application</option><option value="domain">Exact domain</option><option value="domain_suffix">Domain and subdomains</option></select></label>
                <label>Pattern<input v-model.trim="rule.pattern" maxlength="253" required></label>
                <label>Category<input v-model.trim="rule.category" maxlength="50" required></label>
                <div class="actions"><button type="button" :disabled="i===0" @click="moveRule(i,-1)" :aria-label="'Move rule '+(i+1)+' up'">Up</button><button type="button" :disabled="i===ruleDraft.length-1" @click="moveRule(i,1)" :aria-label="'Move rule '+(i+1)+' down'">Down</button><button type="button" @click="ruleDraft.splice(i,1)" :aria-label="'Remove rule '+(i+1)">Remove</button></div>
              </div>
              <div class="actions"><button type="button" :disabled="ruleDraft.length>=100" @click="addRule">Add rule</button><button type="submit" :disabled="busy">Save rules</button></div>
            </form>
          </section>
          <section class="dashboard-panel dashboard-inset">
            <h2>Data &amp; privacy</h2><form class="digital-form" @submit.prevent="save">
              <label>IANA timezone<input v-model="zone" required></label>
              <label>Remote retention (days)<input v-model.number="retention" type="number" min="7" max="365" required></label>
              <button :disabled="busy">Save settings</button>
            </form>
            <p class="muted">Retention and deletion affect PostgreSQL only. ActivityWatch and local queues are independent. Remote deletion prevents replay of deleted UTC hours. Revoke a device to stop future uploads; pause from its local bridge.</p>
          </section>
        </template>
      </template>
    </div>
  </main>
</template>
<style scoped>
.digital-tabs,.digital-rankings,.digital-metrics{display:flex;gap:12px;flex-wrap:wrap}
.digital-download{justify-self:start;width:fit-content}
.pair-code{font-family:monospace;letter-spacing:.08em}
.digital-tabs button[aria-pressed=true]{border-color:var(--text);color:var(--text)}
.digital-device-filter{display:flex;align-items:center;gap:12px}
.digital-metrics>div{flex:1 1 145px;display:grid;gap:4px;padding:8px 0}
.digital-metrics small,.digital-device small{color:var(--muted);font-size:.82rem}
.digital-metrics strong{font-size:1.55rem;font-weight:600;white-space:nowrap}
.digital-rankings>section{flex:1 1 260px;min-width:0}
.digital-ranking{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(30px,1fr) auto;align-items:center;gap:10px;padding:7px 0;font-size:.86rem}
.digital-ranking span{overflow-wrap:anywhere}
.digital-bar{height:7px;background:var(--line);border-radius:8px;overflow:hidden}
.digital-bar i{display:block;height:100%;background:#79a98f;border-radius:8px}
.digital-lane{margin:12px 0;display:grid;gap:5px}
.digital-axis{display:flex;justify-content:space-between;font-size:.8rem;color:var(--muted)}
.digital-track{position:relative;height:32px;background:var(--line);border-radius:5px;overflow:hidden}
.digital-segment{position:absolute;height:100%;min-width:1px;min-height:0;padding:0;border:0;border-radius:0;background:#79a98f}
.digital-segment[data-state=afk]{background:#88919f}.digital-segment[data-state=unknown]{background:#a18d67}
.digital-segment:focus-visible{outline:2px solid var(--text);outline-offset:-2px;z-index:2}
.digital-future{position:absolute;inset-block:0;right:0;background:repeating-linear-gradient(135deg,transparent 0 4px,var(--muted) 4px 5px,transparent 5px 8px);opacity:.28;pointer-events:none}
.digital-coverage{display:grid;gap:6px;padding:8px 0}.digital-coverage small{color:var(--muted);overflow-wrap:anywhere}
.digital-rules{max-width:none!important}.digital-rule{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;align-items:end;border-top:1px solid var(--line);padding:10px 0}.digital-rule input,.digital-rule select{width:100%;min-width:0}
.digital-detail,.digital-issued{padding:12px;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere}
.digital-form{display:grid;gap:12px;max-width:480px}.digital-form button{justify-self:start}
.digital-device{display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px solid var(--line);padding:12px 0;flex-wrap:wrap}
.digital-device>div:first-child{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}
.digital-issued input{width:100%;min-width:0}
.digital-page h2{font-size:1.06rem;margin-top:0}
@media(max-width:500px){.digital-metrics>div{flex-basis:40%}.digital-device-filter{align-items:flex-start;flex-direction:column}.digital-ranking{gap:6px}.digital-ranking strong{font-size:.8rem}}
</style>
