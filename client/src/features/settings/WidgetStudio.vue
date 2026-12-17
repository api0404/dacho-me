<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import WidgetCodeEditor from "./WidgetCodeEditor.vue";

type Version = { id: string; label: string; digest: string; createdAt: string; gateway: boolean };
type Configuration = { refreshMinutes: number; bindings: unknown[] };
type DataSource = {name:string;scopes:string[];description:string;inputSchema:unknown};
type LibraryItem = { widget: string; name: string; builtIn: boolean; revision: string | null; draftId: string | null; developmentId: string | null };
type State = { configuration:Configuration; widget: string; name: string; builtIn: boolean; revision: string | null; draft: (Version & { source: string }) | null; developmentId: string | null; history: Version[]; bundled: string; stableDigest: string | null };
const library = ref<LibraryItem[]>([]), state = ref<State>();
const source = ref(""), title = ref(""), loadedSource = ref(""), loadedTitle = ref("");
const loadedVersion = ref<string | null>(null), busy = ref(false), error = ref(""), notice = ref("");
const stylesheet = ref<{source:string;digest:string;marker:string;revision:string|null}>();
const styleEdit=ref("");
const displayName=ref(""), refreshMinutes=ref(30), bindingText=ref("[]"), dataSources=ref<DataSource[]>([]), dataPreview=ref(""), inspectedSource=ref("");
const sourceInfo=computed(()=>dataSources.value.find(s=>s.name===inspectedSource.value));
function configuration():Configuration { const bindings=JSON.parse(bindingText.value);if(!Array.isArray(bindings))throw Error("Bindings must be an array.");return {refreshMinutes:refreshMinutes.value,bindings}; }
const creating = ref(false), newName = ref(""), newSlug = ref(""), search = ref("");
const widgetId = computed(() => newSlug.value);
const canCreate = computed(() => !!newName.value.trim() && widgetId.value.length<=64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(widgetId.value));
const filtered = computed(() => library.value.filter(w => (w.name+" "+w.widget).toLowerCase().includes(search.value.trim().toLowerCase())));
const dirty = computed(() => source.value!==loadedSource.value || title.value!==loadedTitle.value);
const configurationDirty = computed(()=>!!state.value&&(displayName.value!==state.value.name||refreshMinutes.value!==state.value.configuration.refreshMinutes||bindingText.value!==JSON.stringify(state.value.configuration.bindings,null,2)));
const validLength = computed(() => source.value.length>0 && source.value.length<=16000 && source.value.startsWith("// @dacho-widget-ui\n"));
const published = computed(() => state.value?.history.find(v=>v.id===state.value?.developmentId));
const selectVersion = ref("");
const selected = computed(() => state.value?.history.find(v=>v.id===selectVersion.value));
const endpoint = "/widgets/studio";
function report(e:unknown){error.value=e instanceof Error?e.message:"Request failed.";}
async function task(operation:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;error.value="";notice.value="";
  try{await operation();}catch(e){report(e);}finally{busy.value=false;}
}
function apply(next:State){
  state.value=next;
  displayName.value=next.name;refreshMinutes.value=next.configuration.refreshMinutes;bindingText.value=JSON.stringify(next.configuration.bindings,null,2);dataPreview.value="";
  source.value=loadedSource.value=next.draft?.source??next.bundled;
  loadedVersion.value=next.draft?.id??null;
  selectVersion.value=loadedVersion.value??"";
  title.value=loadedTitle.value=next.draft?.label??"Initial draft";
}
async function refreshLibrary(){
  library.value=(await apiJson<{widgets:LibraryItem[]}>(endpoint+"/library",{cache:"no-store"})).widgets;
}
async function refresh(widget=state.value?.widget){
  await refreshLibrary();
  const id=widget&&library.value.some(item=>item.widget===widget)?widget:library.value[0]?.widget;
  if(!id){state.value=undefined;source.value=loadedSource.value="";title.value=loadedTitle.value="";return;}
  apply(await apiJson<State>(endpoint+"?widget="+encodeURIComponent(id),{cache:"no-store"}));
}
function mayDiscard(){return (!dirty.value&&!configurationDirty.value)||confirm("Discard unsaved widget changes?");}
function loadStylesheet(){void task(async()=>{
  stylesheet.value=await apiJson<{source:string;digest:string;marker:string;revision:string|null}>(endpoint+"/stylesheet",{cache:"no-store"});styleEdit.value=stylesheet.value.source;
});}
async function copyStylesheetMarker(){
  try{await navigator.clipboard.writeText(stylesheet.value?.marker??"// @dacho-widget-ui");notice.value="Stylesheet marker copied.";}catch{notice.value="Copy the marker manually.";}
}
function saveStyle(reset=false){
  if(!stylesheet.value||!confirm("Publish the shared stylesheet to all opted-in widgets? This is executable device code."))return;
  void task(async()=>{
    stylesheet.value=await apiJson<{source:string;digest:string;marker:string;revision:string|null}>(endpoint+"/stylesheet",{method:"PUT",body:JSON.stringify({source:reset?null:styleEdit.value,expectedRevision:stylesheet.value!.revision,confirm:true})});
    styleEdit.value=stylesheet.value!.source;notice.value="Shared stylesheet published.";
  });
}
function loadSources(){void task(async()=>{dataSources.value=(await apiJson<{sources:DataSource[]}>(endpoint+"/sources")).sources;});}
function testBindings(){void task(async()=>{const result=await apiJson(endpoint+"/bindings/test",{method:"POST",body:JSON.stringify(configuration())});dataPreview.value=JSON.stringify(result,null,2);});}
function configure(){
  if(!state.value||(dirty.value&&!confirm("Discard unsaved script changes?"))||!confirm("Apply widget configuration? Changed data bindings need device approval."))return;
  void task(async()=>{
    await apiJson(endpoint+"/configuration",{method:"PUT",body:JSON.stringify({widget:state.value!.widget,name:displayName.value,configuration:configuration(),expectedRevision:state.value!.revision,confirm:true})});
    await refresh();notice.value="Widget configuration saved.";
  });
}
function removeWidget(){
  if(!state.value||!confirm("Delete this widget and revoke its device credentials?"))return;
  void task(async()=>{await apiJson(endpoint+"/delete",{method:"POST",body:JSON.stringify({widget:state.value!.widget,expectedRevision:state.value!.revision,confirm:true})});await refresh();notice.value="Widget deleted.";});
}
function reload(){if(mayDiscard())void task(()=>refresh());}
function choose(widget:string){if(widget!==state.value?.widget&&mayDiscard())void task(()=>refresh(widget));}
function openNew(){
  if(!mayDiscard())return;
  newName.value="";newSlug.value="";creating.value=true;
}
function setNewName(event:Event){
  newName.value=(event.target as HTMLInputElement).value;
  newSlug.value=newName.value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,64).replace(/-+$/g,"");
}
function create(){
  if(!canCreate.value)return;
  void task(async()=>{
    const result=await apiJson<State>(endpoint+"/library",{method:"POST",body:JSON.stringify({widget:widgetId.value,name:newName.value.trim()})});
    creating.value=false;search.value="";apply(result);await refreshLibrary();
    notice.value="Widget created. Edit and save its first draft.";
  });
}
function validate(){if(!validLength.value)return;void task(async()=>{
  const result=await apiJson<{digest:string;bytes:number}>(endpoint+"/validate",{method:"POST",body:JSON.stringify({source:source.value})});
  notice.value="Valid JavaScript syntax · "+result.bytes.toLocaleString()+" bytes. Device behavior is not verified.";
});}
function save(){void task(async()=>{
  if(!state.value||!validLength.value||!title.value.trim())return;
  await apiJson(endpoint+"/draft",{method:"POST",body:JSON.stringify({widget:state.value.widget,source:source.value,label:title.value.trim(),expectedRevision:state.value.revision})});
  await refresh();notice.value="Draft saved. No devices changed.";
});}
function loadVersion(){void task(async()=>{
  if(!selected.value||!state.value||!mayDiscard())return;
  const version=await apiJson<Version&{source:string}>(endpoint+"/versions/"+selected.value.id+"?widget="+encodeURIComponent(state.value.widget),{cache:"no-store"});
  source.value=loadedSource.value=version.source;
  title.value=loadedTitle.value=version.label;loadedVersion.value=version.gateway?version.id:null;
});}
function restoreBundled(){
  if(!state.value||!mayDiscard())return;
  source.value=loadedSource.value=state.value.bundled;loadedVersion.value=null;selectVersion.value="";title.value=loadedTitle.value=state.value.builtIn?"Bundled stable":"Initial draft";
}
function publish(versionId:string|null){
  if(!state.value||dirty.value||busy.value)return;
  const message=versionId?"Publish this exact saved version? It will execute as JavaScript on your opted-in development devices.":state.value.builtIn?"Restore bundled stable for opted-in development devices?":"Disable the published custom widget on opted-in devices?";
  if(!confirm(message))return;
  void task(async()=>{
    await apiJson(endpoint+"/publish",{method:"POST",body:JSON.stringify({widget:state.value!.widget,versionId,expectedRevision:state.value!.revision,confirm:true})});
    await refresh();notice.value=versionId?"Development version published. Refresh the widget to test.":"Development publication reset.";
  });
}
function exportScript(){void task(async()=>{
  const compiled=await apiJson<{source:string}>(endpoint+"/compile",{method:"POST",body:JSON.stringify({source:source.value})});
  const url=URL.createObjectURL(new Blob([compiled.source],{type:"text/javascript"}));
  const link=document.createElement("a");link.href=url;link.download=(state.value?.widget??"widget")+".js";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});}
async function copySource(){
  try{await navigator.clipboard.writeText(source.value);notice.value="Script copied.";}catch{notice.value="Clipboard unavailable. Select the source manually.";}
}
function beforeUnload(event:BeforeUnloadEvent){if(dirty.value||configurationDirty.value){event.preventDefault();event.returnValue="";}}
onMounted(()=>{window.addEventListener("beforeunload",beforeUnload);void task(()=>refresh());});
onBeforeUnmount(()=>window.removeEventListener("beforeunload",beforeUnload));
</script>
<template>
  <section class="dashboard-panel dashboard-inset widget-studio">
    <PageToolbar title="Widget library">
      <button type="button" :disabled="busy" @click="reload"><AppIcon name="sync" :size="16" /> Reload</button>
      <button type="button" :disabled="busy" @click="openNew"><AppIcon name="add" :size="16" /> New</button>
    </PageToolbar>
    <p class="muted">Manage iOS scripts, drafts and development releases. All installed Development widgets share the account stylesheet and configured data gateway.</p>
    <details class="studio-details">
      <summary>Shared widget stylesheet</summary>
      <p class="muted">Use WidgetUI for consistent typography, spacing, native progress bars, refresh controls and states. Start a script with the marker to compose the stylesheet when loading it. Script bodies stay immutable; Development loaders use the current account stylesheet.</p>
      <div class="studio-actions"><button type="button" :disabled="busy" @click="loadStylesheet">Load stylesheet</button><button type="button" @click="copyStylesheetMarker">Copy marker</button></div>
      <div v-if="stylesheet" class="dashboard-stack">
        <textarea v-model="styleEdit" class="stylesheet-source" rows="12" aria-label="Shared JavaScript stylesheet" spellcheck="false"/>
        <div class="studio-actions"><button :disabled="busy" @click="saveStyle()">Publish stylesheet</button><button :disabled="busy" @click="saveStyle(true)">Reset to default</button></div>
      </div>
    </details>
    <form v-if="creating" class="new-widget dashboard-stack" @submit.prevent="create">
      <SectionHeading title="New widget" />
      <label>Name <input :value="newName" maxlength="80" required placeholder="Next workout" @input="setNewName" /></label>
      <label>Widget ID <span class="widget-id"><input v-model="newSlug" required maxlength="64" aria-label="Widget ID" pattern="[a-z0-9]+(-[a-z0-9]+)*" /></span></label>
      <small class="muted">This ID identifies the widget in MCP and its device loader. It cannot be changed here.</small>
      <div class="studio-actions"><button type="submit" :disabled="busy||!canCreate">Create widget</button><button type="button" :disabled="busy" @click="creating=false">Cancel</button></div>
    </form>
    <div v-if="library.length" class="studio-library">
      <input v-if="library.length>4" v-model="search" placeholder="Search widgets" aria-label="Search widgets" />
      <div class="library-grid">
        <button v-for="item in filtered" :key="item.widget" type="button" class="library-item" :aria-pressed="item.widget===state?.widget" :disabled="busy" @click="choose(item.widget)">
          <AppIcon :name="item.builtIn?'nutrition':'file'" :size="20" />
          <span class="library-name"><strong>{{ item.name }}</strong><small>{{ item.builtIn?'Bundled':'Custom' }} · {{ item.widget }}</small></span>
          <small class="library-status">{{ item.developmentId?'Published':item.draftId?'Draft':item.builtIn?'Stable':'New' }}</small>
        </button>
      </div>
      <p v-if="!filtered.length" class="muted">No matching widgets.</p>
    </div>
    <div v-if="state" class="dashboard-stack studio-workspace">
      <SectionHeading :title="state.name">
        <span class="muted studio-status">{{ dirty?'Unsaved changes':state.developmentId?'Development published':'Not published' }}</span>
      </SectionHeading>
      <div class="studio-meta"><span><strong>Development</strong><small>{{ state.developmentId ? published?.label || state.developmentId.slice(0,8) : state.builtIn ? "Bundled stable" : "Not published" }}</small></span><span><strong>Source</strong><small>{{ loadedVersion ? loadedVersion.slice(0,8) : state.builtIn ? "Bundled" : "Starter" }}</small></span></div>
      <details class="studio-details" open>
        <summary>Configuration &amp; data bindings</summary>
        <div class="dashboard-stack">
          <label>Name <input v-model="displayName" maxlength="80"/></label>
          <label>Refresh interval (minutes) <input v-model.number="refreshMinutes" type="number" min="15" max="1440"/></label>
          <p class="muted">Bindings use existing read-only MCP tools. Each item defines key, source, args and selected JSON paths. Device credentials must approve changed bindings.</p>
          <textarea v-model="bindingText" class="stylesheet-source" rows="10" aria-label="Data bindings JSON" spellcheck="false"/>
          <div class="studio-actions"><button :disabled="busy" @click="loadSources">Browse sources</button><button :disabled="busy" @click="testBindings">Test bindings</button><button :disabled="busy" @click="configure">Save configuration</button></div>
          <div v-if="dataSources.length">
            <select v-model="inspectedSource" aria-label="Source schema"><option value="">Choose source</option><option v-for="item in dataSources" :key="item.name" :value="item.name">{{item.name}}</option></select>
            <p v-if="sourceInfo" class="muted">{{sourceInfo.description}}</p>
            <pre v-if="sourceInfo" class="stylesheet-source">{{JSON.stringify(sourceInfo.inputSchema,null,2)}}</pre>
          </div>
          <pre v-if="dataPreview" class="stylesheet-source">{{dataPreview}}</pre>
        </div>
      </details>
      <label>Version label <input v-model="title" maxlength="120" :disabled="busy" /></label>
      <label class="studio-source-label" for="widget-source"><strong>{{ state.widget }}.js</strong><small>{{ source.length.toLocaleString() }} / 16,000 characters</small></label>
      <WidgetCodeEditor v-model="source" :disabled="busy" @save="save" />
      <div class="studio-actions">
        <button type="button" :disabled="busy||!validLength||!title.trim()" @click="save">Save draft</button>
        <button type="button" :disabled="busy||!validLength" @click="validate">Validate</button>
        <button type="button" :disabled="busy||!source" @click="copySource"><AppIcon name="copy" :size="16" /> Copy</button>
        <button type="button" :disabled="busy||!source" @click="exportScript"><AppIcon name="data" :size="16" /> Export .js</button>
        <button type="button" :disabled="busy||dirty||!loadedVersion" @click="publish(loadedVersion)">Publish development</button>
      </div>
      <InlineNotice v-if="notice">{{ notice }}</InlineNotice>
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <details class="studio-details">
        <summary>Version history · {{ state.history.length }}</summary>
        <div class="dashboard-stack">
          <select v-model="selectVersion" aria-label="Saved version">
            <option value="">Select a saved version</option>
            <option v-for="version in state.history" :key="version.id" :value="version.id">{{ version.label }} · {{ new Date(version.createdAt).toLocaleString() }}{{ !version.gateway ? " · Archived" : version.id===state.developmentId ? " · Published" : "" }}</option>
          </select>
          <div class="studio-actions">
            <button type="button" :disabled="busy||!selected" @click="loadVersion">Load version</button>
            <button type="button" :disabled="busy||dirty||!selected||!selected.gateway||selected.id!==loadedVersion" @click="publish(selected!.id)">Publish selected / rollback</button>
            <button type="button" :disabled="busy" @click="restoreBundled">{{ state.builtIn?"Load bundled":"Load starter" }}</button>
            <button type="button" :disabled="busy||dirty||!state.developmentId" @click="publish(null)">{{ state.builtIn?"Reset development":"Disable publication" }}</button>
          </div>
        </div>
      </details>
      <details class="studio-details">
        <summary>Install on iPhone</summary>
        <div class="dashboard-stack">
          <p class="muted">Create a token for this specific widget and enable development below. Download this widget's loader, import it into Scriptable, run it once and explicitly consent. Select the loader in a Home Screen widget. Custom widgets need a published version first. Only trusted code should be published; it runs with Scriptable privileges, never on the server.</p>
          <a :href="'/api/widgets/download/development/'+state.widget" download>Download Development loader</a>
          <a v-if="state.builtIn"  :href="'/api/widgets/download/'+state.widget+'.js'" download>Download bundled stable script</a>
        </div>
      </details>
      <button type="button" :disabled="busy" @click="removeWidget">Delete widget</button>
    </div>
    <InlineNotice v-else-if="error" tone="error">{{ error }}</InlineNotice>
    <p v-else-if="busy" class="muted">Loading widgets…</p>
  </section>
</template>
<style scoped>
.widget-studio{min-width:0;gap:1rem}
.studio-library,.new-widget,.studio-workspace{min-width:0}
.studio-library{display:grid;gap:.65rem}
.library-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:.6rem}
.library-item{display:flex;align-items:center;text-align:left;gap:.7rem;padding:.85rem;min-height:4rem;min-width:0;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:.75rem}
.library-item[aria-pressed="true"]{background:var(--accent-surface);border-color:var(--accent)}
.library-name{flex:1;min-width:0}
.library-name strong,.library-name small{display:block;overflow-wrap:anywhere}
.library-name small,.library-status{color:var(--muted);font-size:.75rem}
.library-status{flex-shrink:0}
.new-widget{border:1px solid var(--line);padding:.9rem;border-radius:.75rem}
.widget-id{display:flex;align-items:center;gap:.25rem}
.widget-id input{flex:1;min-width:0}
.studio-workspace{padding-top:1rem;border-top:1px solid var(--line)}
.studio-meta{display:grid;grid-template-columns:1fr 1fr;gap:.75rem}
.studio-meta>span{border:1px solid var(--line);border-radius:.65rem;padding:.75rem;min-width:0}
.studio-meta small{display:block;color:var(--muted);overflow-wrap:anywhere;margin-top:.25rem}
.studio-source-label,.studio-actions{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.studio-source-label{justify-content:space-between}
.studio-source-label small{color:var(--muted)}
.studio-actions button,.widget-studio :deep(.page-toolbar-controls button){display:inline-flex;align-items:center;gap:.35rem}
.studio-details{border-top:1px solid var(--line);padding-top:.75rem}
.stylesheet-source{width:100%;box-sizing:border-box;max-height:20rem;overflow:auto;white-space:pre;font-size:.8rem;padding:.75rem;border:1px solid var(--line);border-radius:.5rem}
.studio-details summary{cursor:pointer;font-weight:550;margin-bottom:.6rem}
.widget-studio input,.widget-studio select{max-width:100%}
</style>
