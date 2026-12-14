<script setup lang="ts">
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import ConnectionStatus from "../settings/ConnectionStatus.vue";
import "../activity/activity.css";
import AppSheet from "../../shared/mobile/AppSheet.vue";
type Status={state:string;connected:boolean;running:boolean;lastSuccess?:string};
type Preview={records:number;graphs:number;duplicateProfiles:number;possibleDuplicateGroups:number};
const base="/training/sports";
const status=ref<Status>(),busy=ref(false),error=ref(""),notice=ref("");
const file=ref<unknown>(),preview=ref<Preview>(),email=ref(""),code=ref(""),codeSent=ref(false),token=ref("");
const season=ref(new Date().getFullYear()-(new Date().getMonth()<9?1:0));
const managing=ref(false), importing=ref(false),advanced=ref(false);
async function loadStatus(){status.value=(await apiJson<{skiline:Status}>(base+"/providers",{cache:"no-store"})).skiline;}
function changed(){window.dispatchEvent(new CustomEvent("dacho:data-changed",{detail:{path:"/api/training/sports"}}));}
async function act(action:()=>Promise<void>){
  if(busy.value)return;busy.value=true;error.value="";notice.value="";
  try{await action();}catch(e){error.value=e instanceof Error?e.message:"Could not complete the action.";}finally{busy.value=false;}
}
onMounted(()=>{void act(loadStatus);});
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
    notice.value=result.added+" added · "+result.updated+" updated · "+result.unchanged+" unchanged";file.value=undefined;preview.value=undefined;changed();
  });
}
async function sendCode(){await act(async()=>{await apiJson(base+"/skiline/request-code",{method:"POST",body:JSON.stringify({email:email.value})});codeSent.value=true;notice.value="Check your email."});}
async function verify(){await act(async()=>{const value=code.value;code.value="";await apiJson(base+"/skiline/verify-code",{method:"POST",body:JSON.stringify({email:email.value,code:value})});codeSent.value=false;email.value="";await loadStatus();});}
async function connectToken(){await act(async()=>{const value=token.value;token.value="";await apiJson(base+"/skiline/connection",{method:"PUT",body:JSON.stringify({token:value})});await loadStatus();});}
async function sync(){await act(async()=>{const result=await apiJson<{added:number;updated:number;graphs:number;records:number}>(base+"/skiline/sync",{method:"POST",body:JSON.stringify({season:season.value})});notice.value=result.added+" added · "+result.updated+" updated · "+result.graphs+"/"+result.records+" graphs fetched";changed();await loadStatus();});}
async function disconnect(){if(!confirm("Disconnect Skiline? Imported records remain."))return;await act(async()=>{await apiJson(base+"/skiline/connection",{method:"DELETE"});await loadStatus();});}

</script>
<template>
  <div class="dashboard-stack">
    <InlineNotice v-if="error" tone="error">{{ error }} <button type="button" @click="act(loadStatus)">Refresh</button></InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
    <LoadingSkeleton v-if="!status&&!error" label="Checking Skiline…" />
    <section v-else class="dashboard-panel dashboard-inset">
      <SectionHeading title="Connection" />
      <ConnectionStatus :label="status?.state.replaceAll('_',' ')??'Status unavailable'" :failed="status?.state==='auth_required'" />
      <p v-if="status?.lastSuccess" class="muted">Last successful import · {{ new Date(status.lastSuccess).toLocaleString() }}</p>
      <p class="muted">Import ski-pass records without continuous GPS tracking. Imported records remain when disconnected.</p>
      <div class="page-toolbar-controls">
        <button type="button" :disabled="busy" @click="managing=true">{{ status?.connected?'Reconnect':'Connect Skiline' }}</button>
        <button v-if="status?.connected" type="button" :disabled="busy||status.running" @click="disconnect">Disconnect</button>
      </div>
    </section>
    <section v-if="status?.connected" class="dashboard-panel dashboard-inset">
      <SectionHeading title="Synchronize" />
      <form class="activity-editor" @submit.prevent="sync">
        <label>Season starting year<input v-model.number="season" type="number" min="2009" :max="new Date().getFullYear()" required /></label>
        <button class="dashboard-primary" :disabled="busy||status.running">{{ busy?'Synchronizing…':'Sync season' }}</button>
      </form>
      <p class="muted">Missing profiles are prioritized; repeat a partial import to continue. Unattended synchronization is not enabled.</p>
    </section>
    <section class="dashboard-panel dashboard-inset">
      <SectionHeading title="Historical data"><button type="button" @click="importing=true">Import JSON</button></SectionHeading>
      <p class="muted">Preview a Skiline export before importing. Repeated imports update existing records.</p>
      <a href="/training#all-sessions">View activity history</a>
    </section>
    <AppSheet :open="managing" title="Connect Skiline" close-text="Close" @close="managing=false;code='';token=''">
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <p v-if="notice" role="status">{{ notice }}</p>
      <form class="activity-editor" @submit.prevent="sendCode">
        <label>Email<input v-model="email" type="email" required autocomplete="email" /></label>
        <button class="dashboard-primary" :disabled="busy">{{ codeSent?'Send another code':'Send email code' }}</button>
      </form>
      <form v-if="codeSent" class="activity-editor" @submit.prevent="verify">
        <label>Five-digit code<input v-model="code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="one-time-code" required /></label>
        <button class="dashboard-primary" :disabled="busy">Connect</button>
      </form>
      <button type="button" @click="advanced=!advanced">Advanced connection options</button>
      <form v-if="advanced" class="activity-editor" @submit.prevent="connectToken">
        <label>Existing MySkiline token<input v-model="token" type="password" maxlength="16384" autocomplete="off" required /></label>
        <button :disabled="busy">Connect token</button>
      </form>
    </AppSheet>
    <AppSheet :open="importing" title="Import ski history" close-text="Close" @close="importing=false">
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <p v-if="notice" role="status">{{ notice }}</p>
      <label>Skiline export<input type="file" accept=".json,application/json" :disabled="busy" @change="chooseFile" /></label>
      <template v-if="preview">
        <dl class="activity-summary"><div class="dashboard-stat"><dt>Records</dt><dd>{{ preview.records }}</dd></div><div class="dashboard-stat"><dt>Profiles</dt><dd>{{ preview.graphs }}</dd></div><div class="dashboard-stat"><dt>Exact duplicates</dt><dd>{{ preview.duplicateProfiles }}</dd></div><div class="dashboard-stat"><dt>Review groups</dt><dd>{{ preview.possibleDuplicateGroups }}</dd></div></dl>
        <button class="dashboard-primary" :disabled="busy" @click="importFile">Import records</button>
      </template>
    </AppSheet>
  </div>
</template>
<style src="../physical-activity/activity-editor.css"></style>
