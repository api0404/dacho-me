<script setup lang="ts">
import { computed,onActivated,onMounted,onUnmounted,ref,watch } from 'vue';
import { apiJson } from '../../shared/api';
import { appUser,loadAccess } from '../../shared/mobile/access';
import { locationUrl,navigate } from '../../shared/navigation';
import { signInUrl } from '../../shared/session';
import { toast } from '../../shared/mobile/toast';
import PageHeader from '../../shared/PageHeader.vue';
import AppSheet from '../../shared/mobile/AppSheet.vue';
import LoadingSkeleton from '../../shared/LoadingSkeleton.vue';
import InlineNotice from '../../shared/InlineNotice.vue';
import GoalProgress from './GoalProgress.vue';
import GoalChart from './GoalChart.vue';
import { number,percent,targetLabel,dateLabel,daysLabel,type Overview,type EvaluatedGoal } from './model';
const data=ref<Overview>(),error=ref(''),loading=ref(false),busy=ref(false),editor=ref<'goal'|'milestone'|''>('');
const selected=computed(()=>data.value?.goals.find(g=>g.id===locationUrl.value.searchParams.get('goal')));
const selectedId=computed(()=>locationUrl.value.searchParams.get('goal'));
const configure=computed(()=>!data.value?.sources||!data.value?.connected||locationUrl.value.searchParams.has('configure'));
const groups=computed(()=>[...(data.value?.milestones??[]).sort((a,b)=>a.deadline.localeCompare(b.deadline)).map(m=>({...m,goals:data.value!.goals.filter(g=>g.milestone===m.id)})),{id:'',name:'Individual goals',deadline:'',remainingDays:0,total:0,achieved:0,goals:data.value?.goals.filter(g=>!g.milestone||!data.value?.milestones.some(m=>m.id===g.milestone))??[]}].filter(m=>m.id||m.goals.length));
const draft=ref({id:'',name:'',type:'body_weight',exercise:'',target:'',targetMax:'',reps:'8',sets:'3',milestone:'',deadline:'',booking:''});
const milestoneDraft=ref({id:'',name:'',deadline:'',booking:''});
const parent=ref(''),legacyPage=ref(''),sourceGoals=ref(''),sourceMilestones=ref('');
const compatible=computed(()=>data.value?.exercises.filter(e=>draft.value.type==='sets_reps'?e.mode!=='assisted':['barbell','dumbbell','equipment','weighted'].includes(e.mode))??[]);
let lastLoaded=0;
async function load(){if(loading.value)return;loading.value=true;error.value='';try{await loadAccess();if(!appUser.value){location.replace(signInUrl(true));return;}data.value=await apiJson<Overview>('/goals/overview',{cache:'no-store'});lastLoaded=Date.now();}catch(cause){error.value=cause instanceof Error?cause.message:'Could not load goals.';}finally{loading.value=false;}}
async function run(action:()=>Promise<unknown>,message:string){if(busy.value)return;busy.value=true;error.value='';try{await action();editor.value='';toast(message);await load();}catch(cause){error.value=cause instanceof Error?cause.message:'Could not save your change.';toast(error.value,'error');}finally{busy.value=false;}}
function editGoal(goal?:EvaluatedGoal,milestone=''){
 draft.value=goal?{id:goal.id,name:goal.name,type:goal.type,exercise:goal.exercise,target:String(goal.target),targetMax:goal.targetMax==null?'':String(goal.targetMax),reps:String(goal.reps||8),sets:String(goal.sets),milestone:goal.milestone??'',deadline:goal.deadline,booking:crypto.randomUUID()}:{id:'',name:'',type:data.value?.types[0]??'body_weight',exercise:'',target:'',targetMax:'',reps:'8',sets:'3',milestone,deadline:'',booking:crypto.randomUUID()};editor.value='goal';
}
function editMilestone(milestone?:NonNullable<Overview['milestones']>[number]){milestoneDraft.value={id:milestone?.id??'',name:milestone?.name??'',deadline:milestone?.deadline??'',booking:crypto.randomUUID()};editor.value='milestone';}
function decimal(value:string){return Number(value.replace(',','.'));}
async function saveGoal(){const d=draft.value;await run(()=>apiJson('/goals'+(d.id?'/'+d.id:''),{method:d.id?'PUT':'POST',body:JSON.stringify({...d,target:decimal(d.target||'0'),targetMax:d.targetMax?decimal(d.targetMax):null,reps:Number(d.reps),sets:Number(d.sets)})}),'Goal saved');}
async function saveMilestone(){const d=milestoneDraft.value;await run(()=>apiJson('/goals/milestones'+(d.id?'/'+d.id:''),{method:d.id?'PUT':'POST',body:JSON.stringify(d)}),'Milestone saved');}
async function removeGoal(goal:EvaluatedGoal){if(!confirm('Delete '+goal.name+'?'))return;await run(()=>apiJson('/goals/'+goal.id,{method:'DELETE'}),'Goal deleted');if(selectedId.value===goal.id)navigate('/goals',{replace:true});}
async function removeMilestone(id:string){if(!confirm('Delete this empty milestone?'))return;await run(()=>apiJson('/goals/milestones/'+id,{method:'DELETE'}),'Milestone deleted');}
const exerciseLabel=(series:string)=>{const entry=data.value?.exercises.find(e=>e.series===series);return entry?`${entry.name} · ${entry.mode}${entry.perSide?' · per side':''}`:'Choose an exercise';};
const typeLabels:Record<string,string>={body_weight:'Body weight',weight_reps:'Exercise weight × repetitions',sets_reps:'Exercise sets × repetitions'};
watch(()=>draft.value.exercise,series=>{if(series&&!draft.value.name)draft.value.name=data.value?.exercises.find(e=>e.series===series)?.name??'';});
watch(()=>draft.value.type,type=>{if(type==='body_weight'&&!draft.value.name)draft.value.name='Body weight';});
function refresh(){if(location.pathname.startsWith('/goals'))void load();}
onMounted(()=>{void load();window.addEventListener('dacho:resume',refresh);window.addEventListener('dacho:clear-records',refresh);});
onActivated(()=>{if(Date.now()-lastLoaded>60000)void load();});
onUnmounted(()=>{window.removeEventListener('dacho:resume',refresh);window.removeEventListener('dacho:clear-records',refresh);});
</script>
<template>
 <main class="goals-page dashboard-page page-grid site-frame">
  <PageHeader :title="selected?.name || 'Goals'" />
  <div class="page-body dashboard-stack">
   <InlineNotice v-if="error" tone="error">{{ error }} <button type="button" @click="load">Retry</button></InlineNotice>
   <LoadingSkeleton v-if="!data && loading" label="Loading goals…" />
   <template v-if="data">
    <template v-if="selected">
     <div class="goals-toolbar"><a href="/goals">All goals</a><div><button type="button" :disabled="busy" @click="editGoal(selected)">Edit goal</button><button type="button" :disabled="busy" @click="removeGoal(selected)">Delete</button></div></div>
     <section class="goal-detail" :aria-label="selected.name">
      <h2 class="goal-detail-name">{{ selected.name }}</h2>
      <div class="goal-detail-target"><strong>{{ targetLabel(selected) }}</strong><span>{{ selected.achievedAt?'Achieved '+dateLabel(selected.achievedAt):selected.status==='invalid'?'Needs configuration':selected.status==='missing'?'No compatible records':selected.status==='outdated'?'Outdated records':daysLabel(selected.remainingDays) }}</span></div>
      <GoalProgress :goal="selected" />
      <dl class="goal-metrics"><div><dt>Baseline · {{ selected.baseline ? dateLabel(selected.baseline.day) : 'not recorded' }}</dt><dd>{{ selected.baseline?.label || '—' }}</dd></div><div><dt>Current · {{ selected.current ? dateLabel(selected.current.day) : 'no records' }}</dt><dd>{{ selected.current?.label || '—' }}</dd></div><div><dt>Change since baseline</dt><dd>{{ number(selected.actualChange) }} {{ selected.unit }} · {{ percent(selected.progress) }}</dd></div><div><dt>Required each week until {{ dateLabel(selected.deadline) }}</dt><dd>{{ number(selected.requiredWeekly) }} {{ selected.unit }}/week</dd></div></dl>
      <GoalChart :goal="selected" />
      <p v-if="selected.type === 'weight_reps'" class="muted goal-method">Epley estimates show strength proximity. Achievement requires {{ targetLabel(selected) }} in a recorded set.</p>
      <p v-if="selected.type === 'sets_reps'" class="muted goal-method">Required sets must be completed in the same recorded session.</p>
      <h2>Underlying {{ selected.type === 'body_weight' ? 'measurements' : 'sessions' }}</h2>
      <ul class="goal-records"><li v-for="(point,index) in [...selected.records].reverse()" :key="point.id+index"><a :href="selected.type==='body_weight'?'/weight?date='+point.day:'/training?session='+encodeURIComponent(point.id)+'#sessions'"><span>{{ dateLabel(point.day) }}</span><strong>{{ point.label }}</strong><span v-if="point.achieved">Target performed</span></a></li></ul>
      <p v-if="!selected.records.length" class="muted">{{ selected.exercise || selected.type==='body_weight' ? 'No compatible records yet.' : 'Edit this goal to bind it to a recorded exercise.' }}</p>
     </section>
    </template>
    <p v-else-if="selectedId">This goal is unavailable. <a href="/goals">All goals</a></p>
    <template v-else>
     <p v-if="!data.types.length" class="muted">Goals require Body or Activity access.</p>
     <section v-if="configure && data.types.length" class="goals-connection dashboard-panel dashboard-inset">
      <h2>Goals in Notion</h2>
      <p v-if="!data.connected"><a href="/more?settings=notion">Connect your existing Notion integration</a></p>
      <template v-else>
       <form v-if="!data.sources" @submit.prevent="run(()=>apiJson('/goals/setup',{method:'POST',body:JSON.stringify({page:parent})}),'Goals connected')"><label>Notion parent page<input v-model.trim="parent" type="url" placeholder="https://www.notion.so/…" required></label><button :disabled="busy">{{ busy?'Connecting…':'Create Goals & Milestones tables' }}</button></form>
       <details><summary>Use existing data sources</summary><form @submit.prevent="run(()=>apiJson('/goals/settings',{method:'PUT',body:JSON.stringify({goals:sourceGoals,milestones:sourceMilestones})}),'Sources connected')"><label>Goals data source ID<input v-model.trim="sourceGoals" required></label><label>Milestones data source ID<input v-model.trim="sourceMilestones" required></label><button :disabled="busy">Connect sources</button></form></details>
       <form v-if="data.sources" @submit.prevent="run(()=>apiJson('/goals/import',{method:'POST',body:JSON.stringify({page:legacyPage})}),'Existing goals imported')"><label>Import a dated Notion goals checklist<input v-model.trim="legacyPage" type="url" placeholder="https://www.notion.so/…" required></label><button :disabled="busy">Import existing goals</button></form>
      </template>
     </section>
     <template v-if="data.sources && data.connected && data.types.length">
      <div class="goals-toolbar"><span>{{ data.goals.filter(g=>g.achievedAt).length }}/{{ data.goals.length }} achieved</span><div><button type="button" @click="editMilestone()">New milestone</button><button type="button" class="dashboard-primary" @click="editGoal()">New goal</button></div></div>
      <InlineNotice v-for="issue in data.errors" :key="issue" tone="error">{{ issue }}</InlineNotice>
      <section v-for="group in groups" :key="group.id" class="goal-group" :aria-label="group.name">
       <header class="goals-group-heading"><div><h2>{{ group.name }}</h2><p v-if="group.id">{{ dateLabel(group.deadline) }} · {{ daysLabel(group.remainingDays) }} · {{ group.achieved }}/{{ group.total }} achieved</p></div><div v-if="group.id" class="goals-group-actions"><button type="button" @click="editMilestone(group)">Edit milestone</button><button v-if="!group.goals.length" type="button" :disabled="busy" @click="removeMilestone(group.id)">Delete</button></div></header>
       <ul class="goal-list"><li v-for="goal in group.goals" :key="goal.id"><a :href="'/goals?goal='+goal.id" class="goal-row"><div class="goal-row-title"><h3>{{ goal.name }}</h3><span>{{ goal.status==='invalid'?'Needs configuration':goal.achievedAt?'Achieved':goal.stale?'Outdated':!goal.current?'No records':goal.remainingDays<0?'Overdue':'Active' }}</span></div><p>{{ goal.current?.label || (goal.exercise?'No compatible records':'Select a recorded exercise') }}<span v-if="goal.current"> · {{ dateLabel(goal.current.day) }}</span></p><GoalProgress :goal="goal" /><p class="goal-weekly">Required: {{ number(goal.requiredWeekly) }} {{ goal.unit }}/week</p></a></li></ul>
       <p v-if="!group.goals.length" class="muted">No goals yet. <button type="button" @click="editGoal(undefined,group.id)">Add goal</button></p>
      </section>
      <p v-if="!data.goals.length && !data.milestones.length" class="muted">Create a goal or milestone, or <a href="/goals?configure=1">import your existing Notion goals</a>.</p>
     </template>
    </template>
   </template>
  </div>
  <AppSheet :open="editor==='goal'" :title="draft.id?'Edit goal':'New goal'" @close="editor=''">
   <form class="goal-form" @submit.prevent="saveGoal">
    <fieldset :disabled="busy"><label>Goal type<select v-model="draft.type" aria-label="Goal type"><option v-for="type in data?.types" :key="type" :value="type">{{ typeLabels[type] }}</option></select></label>
    <label v-if="draft.type!=='body_weight'">Exercise<select v-model="draft.exercise" aria-label="Exercise" required><option disabled value="">Choose a recorded exercise</option><option v-if="draft.exercise&&!compatible.some(e=>e.series===draft.exercise)" :value="draft.exercise">Unavailable exercise · choose another</option><option v-for="exercise in compatible" :key="exercise.series" :value="exercise.series">{{ exerciseLabel(exercise.series) }}</option></select></label>
    <label>Name<input v-model.trim="draft.name" maxlength="100" required></label>
    <div class="goal-form-columns"><label>{{ draft.type==='body_weight'?'Target weight (kg)':draft.type==='sets_reps'?'Minimum load (kg; 0 = any load)':'Weight (kg)' }}<input v-model="draft.target" inputmode="decimal" :required="draft.type!=='sets_reps'"></label><label v-if="draft.type==='body_weight'">Range maximum (optional)<input v-model="draft.targetMax" inputmode="decimal"></label><label v-if="draft.type==='sets_reps'">Sets<input v-model="draft.sets" inputmode="numeric" required></label><label v-if="draft.type!=='body_weight'">Repetitions<input v-model="draft.reps" inputmode="numeric" required></label></div>
    <label>Milestone<select v-model="draft.milestone" aria-label="Milestone"><option value="">Individual goal</option><option v-for="milestone in data?.milestones" :key="milestone.id" :value="milestone.id">{{ milestone.name }} · {{ dateLabel(milestone.deadline) }}</option></select></label><label v-if="!draft.milestone">Target date<input v-model="draft.deadline" type="date" required></label>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice><button class="dashboard-primary" type="submit">{{ busy?'Saving…':'Save goal' }}</button></fieldset>
   </form>
  </AppSheet>
  <AppSheet :open="editor==='milestone'" :title="milestoneDraft.id?'Edit milestone':'New milestone'" @close="editor=''">
   <form class="goal-form" @submit.prevent="saveMilestone"><fieldset :disabled="busy"><label>Name<input v-model.trim="milestoneDraft.name" maxlength="100" required></label><label>Target date<input v-model="milestoneDraft.deadline" type="date" required></label><InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice><button class="dashboard-primary" type="submit">{{ busy?'Saving…':'Save milestone' }}</button></fieldset></form>
  </AppSheet>
 </main>
</template>
<style>
.goals-page {min-width:0;}
.goals-toolbar,.goals-group-heading,.goal-row-title,.goal-detail-target {display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;}
.goals-toolbar>div,.goals-group-actions {display:flex;gap:8px;flex-wrap:wrap;}
.goals-toolbar>span,.goals-group-heading p,.goal-row-title>span,.goal-row>p,.goal-detail-target>span {color:var(--muted);font-size:.8rem;}
.goals-page h2 {margin:0;font-size:1.05rem;font-weight:600;}
.goals-page h3 {margin:0;font-size:1rem;font-weight:500;}
.goals-group-heading {padding:8px 0 12px;border-bottom:1px solid var(--line);}
.goals-group-heading p {margin:5px 0 0;}
.goal-list,.goal-records {list-style:none;padding:0;margin:0;}
.goal-list>li,.goal-records>li {border-bottom:1px solid var(--line);}
.goal-row {display:block;padding:18px 0;color:var(--text);text-decoration:none;}
.goal-row:hover h3 {text-decoration:underline;text-underline-offset:3px;}
.goal-row:active {opacity:.65;}
.goal-row p {margin:6px 0 12px;}
.goal-row .goal-weekly {margin:9px 0 0;font-size:.75rem;}
.goal-progress {max-width:38rem;}
.goal-detail {min-width:0;}
.goal-detail-target {margin-bottom:20px;}
.goal-detail-target>strong {font-size:1.4rem;font-weight:500;}
.goal-metrics {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-block:28px;}
.goal-metrics dt {color:var(--muted);font-size:.8rem;}
.goal-metrics dd {margin:6px 0 0;font-size:1rem;overflow-wrap:anywhere;}
.goal-method {font-size:.8rem;margin-block:20px;}
.goal-records a {display:flex;flex-wrap:wrap;gap:6px 16px;justify-content:space-between;padding:14px 0;color:var(--text);text-decoration:none;font-size:.875rem;}
.goal-records a>span {color:var(--muted);}
.goal-form fieldset {border:0;padding:0;margin:0;display:grid;gap:16px;min-width:0;}
.goal-form label {display:grid;gap:6px;min-width:0;}
.goal-form input,.goal-form select {min-width:0;width:100%;box-sizing:border-box;font-size:16px;}
.goal-form-columns {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
.goals-connection form {margin-block:16px;}
.goals-connection details {margin-block:16px;}
@media(min-width:900px){.goal-list {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:32px;}}
@media(max-width:360px){.goal-metrics{grid-template-columns:1fr;}}

.goal-detail-name {display:none;}
.has-mobile-shell .goal-detail-name {display:block;margin:0 0 16px;font-size:1.2rem;}

.goals-group-heading>div {min-width:0;max-width:100%;overflow-wrap:anywhere;}
.goal-row-title h3,.goal-detail-name {min-width:0;max-width:100%;overflow-wrap:anywhere;}
</style>
