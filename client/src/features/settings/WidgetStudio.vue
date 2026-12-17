<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
type Version = { id: string; label: string; digest: string; createdAt: string };
type State = { revision: string | null; draft: (Version & { source: string }) | null; developmentId: string | null; history: Version[]; bundled: string; stableDigest: string };
const state=ref<State>(), source=ref(""), title=ref("Design iteration"), loadedSource=ref("");
const loadedVersion=ref<string|null>(null), busy=ref(false), error=ref(""), notice=ref("");
const dirty=computed(()=>source.value!==loadedSource.value);
const validLength=computed(()=>source.value.length>0&&source.value.length<=32000);
const published=computed(()=>state.value?.history.find(v=>v.id===state.value?.developmentId));
const selectVersion=ref("");
const selected=computed(()=>state.value?.history.find(v=>v.id===selectVersion.value));
function report(e:unknown){error.value=e instanceof Error?e.message:"Request failed.";}
async function task(operation:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;error.value="";notice.value="";
  try{await operation();}catch(e){report(e);}finally{busy.value=false;}
}
function apply(next:State){
  state.value=next;
  source.value=next.draft?.source??next.bundled;
  loadedSource.value=source.value;
  loadedVersion.value=next.draft?.id??null;
  selectVersion.value=loadedVersion.value??"";
  title.value=next.draft?.label??"Design iteration";
}
async function refresh(){
  apply(await apiJson<State>("/widgets/studio",{cache:"no-store"}));
}
function reload(){if(!dirty.value||confirm("Discard unsaved editor changes?"))void task(refresh);}
function validate(){void task(async()=>{
  const result=await apiJson<{digest:string;bytes:number}>("/widgets/studio/validate",{method:"POST",body:JSON.stringify({source:source.value})});
  notice.value="Valid JavaScript syntax · "+result.bytes.toLocaleString()+" bytes";
});}
function save(){void task(async()=>{
  if(!state.value||!validLength.value||!title.value.trim())return;
  await apiJson("/widgets/studio/draft",{method:"POST",body:JSON.stringify({widget:"nutrition",source:source.value,label:title.value.trim(),expectedRevision:state.value.revision})});
  await refresh();
  notice.value="Draft saved. No devices changed.";
});}
function loadVersion(){void task(async()=>{
  if(!selected.value||dirty.value&&!confirm("Discard unsaved editor changes?"))return;
  const version=await apiJson<Version&{source:string}>("/widgets/studio/versions/"+selected.value.id,{cache:"no-store"});
  source.value=loadedSource.value=version.source;
  title.value=version.label;loadedVersion.value=version.id;
});}
function restoreBundled(){
  if(!state.value||dirty.value&&!confirm("Discard unsaved editor changes?"))return;
  source.value=loadedSource.value=state.value.bundled;loadedVersion.value=null;selectVersion.value="";title.value="Bundled stable";
}
function publish(versionId:string|null){
  if(!state.value||dirty.value)return;
  const message=versionId?"Publish this exact saved version? It will execute as JavaScript on your opted-in development devices.":"Restore the bundled stable script for all opted-in development devices?";
  if(!confirm(message))return;
  void task(async()=>{
    await apiJson("/widgets/studio/publish",{method:"POST",body:JSON.stringify({widget:"nutrition",versionId,expectedRevision:state.value!.revision,confirm:true})});
    await refresh();notice.value=versionId?"Development version published. Refresh the widget to test.":"Development channel restored to bundled stable.";
  });
}
function exportScript(){
  const url=URL.createObjectURL(new Blob([source.value],{type:"text/javascript"}));
  const link=document.createElement("a");link.href=url;link.download="Nutrition.js";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function copySource(){
  try{await navigator.clipboard.writeText(source.value);notice.value="Script copied.";}catch{notice.value="Clipboard unavailable. Select the source manually.";}
}
onMounted(()=>void task(refresh));
</script>
<template>
  <section class="dashboard-panel dashboard-inset widget-studio">
    <header class="studio-heading"><div><h2>Widget Studio</h2><p class="muted">Admin · Nutrition · Development</p></div><button type="button" :disabled="busy" @click="reload">Reload</button></header>
    <p class="muted">Edit and test scripts without deploying the app. Stable widgets are not affected.</p>
    <div v-if="state" class="dashboard-stack">
      <div class="studio-channel"><strong>Development</strong><span>{{ state.developmentId ? published?.label || state.developmentId.slice(0,8) : "Bundled stable" }}</span></div>
      <label>Version label <input v-model="title" maxlength="120" :disabled="busy" /></label>
      <label class="studio-source-label" for="widget-source"><span>Nutrition.js</span><small>{{ source.length.toLocaleString() }} / 32,000 · {{ dirty ? "Unsaved" : "Saved source" }}</small></label>
      <textarea id="widget-source" v-model="source" :disabled="busy" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="Widget JavaScript source" />
      <div class="studio-actions">
        <button type="button" :disabled="busy||!validLength" @click="validate">Validate</button>
        <button type="button" :disabled="busy||!validLength||!title.trim()" @click="save">Save draft</button>
        <button type="button" :disabled="busy||!source" @click="copySource">Copy</button>
        <button type="button" :disabled="busy||!source" @click="exportScript">Export .js</button>
        <button type="button" :disabled="busy||dirty||!loadedVersion" @click="publish(loadedVersion)">Publish development</button>
      </div>
      <div class="dashboard-stack">
        <h3>Version history</h3>
        <select v-model="selectVersion" aria-label="Saved version">
          <option value="">Select a saved version</option>
          <option v-for="version in state.history" :key="version.id" :value="version.id">{{ version.label }} · {{ new Date(version.createdAt).toLocaleString() }}{{ version.id===state.developmentId ? " · Published" : "" }}</option>
        </select>
        <div class="studio-actions">
          <button type="button" :disabled="busy||!selected" @click="loadVersion">Load version</button>
          <button type="button" :disabled="busy||dirty||!selected||selected.id!==loadedVersion" @click="publish(selected!.id)">Publish selected / rollback</button>
          <button type="button" :disabled="busy" @click="restoreBundled">Load bundled</button>
          <button type="button" :disabled="busy||dirty||!state.developmentId" @click="publish(null)">Reset development</button>
        </div>
      </div>
      <div class="dashboard-stack">
        <h3>Development device setup</h3>
        <p class="muted">Enable development for a device token above. Import the separate loader into Scriptable, run it once and explicitly consent. Select that script in a separate Home Screen widget. Published code runs on the device with Scriptable privileges; only publish trusted code. No code runs on the server.</p>
        <a href="/api/widgets/download/development.js" download>Download Development loader</a>
      </div>
    </div>
    <p v-if="notice" role="status">{{ notice }}</p><p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.widget-studio{min-width:0;gap:1rem}
.studio-heading,.studio-channel,.studio-source-label{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
.studio-heading h2,.studio-heading p{margin:0}
.studio-channel{padding:.75rem;border:1px solid currentColor;border-radius:.65rem}
.studio-actions{display:flex;gap:.5rem;flex-wrap:wrap}
#widget-source{box-sizing:border-box;width:100%;min-width:0;min-height:22rem;resize:vertical;font: .8rem/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;tab-size:2;white-space:pre;overflow:auto;padding:.85rem}
.studio-source-label small{opacity:.7}
.widget-studio input,.widget-studio select{max-width:100%}
</style>
