<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiJson } from '../../shared/api';
import InlineNotice from '../../shared/InlineNotice.vue';
import LoadingSkeleton from '../../shared/LoadingSkeleton.vue';
import { toast } from '../../shared/mobile/toast';
type Settings = { connected:boolean; sources:{goals:string;milestones:string}|null };
const settings=ref<Settings>(),busy=ref(false),error=ref('');
const parent=ref(''),legacyPage=ref(''),sourceGoals=ref(''),sourceMilestones=ref('');
async function load(){settings.value=await apiJson<Settings>('/goals/settings',{cache:'no-store'});sourceGoals.value=settings.value.sources?.goals??'';sourceMilestones.value=settings.value.sources?.milestones??'';}
async function run(action:()=>Promise<unknown>,message:string){if(busy.value)return;busy.value=true;error.value='';try{await action();await load();toast(message);}catch(cause){error.value=cause instanceof Error?cause.message:'Could not update Goals settings.';}finally{busy.value=false;}}
onMounted(()=>{void load().catch(cause=>{error.value=cause instanceof Error?cause.message:'Could not load Goals settings.';});});
</script>
<template>
 <div class="dashboard-stack goals-settings">
  <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  <LoadingSkeleton v-if="!settings && !error" label="Loading Goals settings…" />
  <section v-if="settings" class="dashboard-panel dashboard-inset">
   <h2>Notion connection</h2>
   <p v-if="!settings.connected"><a href="/more?settings=notion">Connect your existing Notion integration</a></p>
   <template v-else>
    <p class="muted">{{ settings.sources ? 'Connected' : 'Not configured' }}</p>
    <form v-if="!settings.sources" @submit.prevent="run(()=>apiJson('/goals/setup',{method:'POST',body:JSON.stringify({page:parent})}),'Goals connected')"><label>Notion parent page<input v-model.trim="parent" type="url" placeholder="https://www.notion.so/…" required :disabled="busy"></label><button :disabled="busy">{{ busy?'Connecting…':'Create Goals & Milestones tables' }}</button></form>
    <details><summary>Data sources</summary><form @submit.prevent="run(()=>apiJson('/goals/settings',{method:'PUT',body:JSON.stringify({goals:sourceGoals,milestones:sourceMilestones})}),'Sources connected')"><label>Goals data source ID<input v-model.trim="sourceGoals" required :disabled="busy"></label><label>Milestones data source ID<input v-model.trim="sourceMilestones" required :disabled="busy"></label><button :disabled="busy">Save sources</button></form></details>
   </template>
  </section>
  <section v-if="settings?.connected && settings.sources" class="dashboard-panel dashboard-inset">
   <details><summary>Import existing goals</summary><form @submit.prevent="run(()=>apiJson('/goals/import',{method:'POST',body:JSON.stringify({page:legacyPage})}),'Existing goals imported')"><label>Notion checklist page<input v-model.trim="legacyPage" type="url" placeholder="https://www.notion.so/…" required :disabled="busy"></label><button :disabled="busy">{{ busy?'Importing…':'Import goals' }}</button></form></details>
  </section>
 </div>
</template>
<style scoped>
.goals-settings h2 {margin:0;font-size:1.05rem;}
.goals-settings p {margin:10px 0;}
.goals-settings form {display:grid;gap:12px;margin-top:16px;max-width:38rem;}
.goals-settings label {display:grid;gap:6px;min-width:0;}
.goals-settings input {width:100%;min-width:0;box-sizing:border-box;font-size:16px;}
.goals-settings button {justify-self:start;}
.goals-settings summary {cursor:pointer;}
</style>
