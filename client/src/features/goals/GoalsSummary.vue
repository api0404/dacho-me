<script setup lang="ts">
import { computed,onMounted,ref } from 'vue';
import { useRecordRefresh } from '../../shared/useRecordRefresh';
import { apiJson } from '../../shared/api';
import { appUser,loadAccess } from '../../shared/mobile/access';
import AppIcon from '../../shared/mobile/AppIcon.vue';
import GoalProgress from './GoalProgress.vue';
import { dateLabel, daysLabel, goalsByProximity, type Overview } from './model';
const data=ref<Overview>(),error=ref(false);
const milestone=computed(()=>data.value?.milestones.filter(m=>m.total>m.achieved).sort((a,b)=>(a.remainingDays<0?1:0)-(b.remainingDays<0?1:0)||Math.abs(a.remainingDays)-Math.abs(b.remainingDays))[0]);
const goals=computed(()=>goalsByProximity(data.value?.goals.filter(g=>(!milestone.value||g.milestone===milestone.value.id)&&!g.achievedAt)??[]).slice(0,4));
const refresh=useRecordRefresh({domains:['goals'],isActive:()=>location.pathname.replace(/\/$/,'')==='/home',load});
async function load(){const version=refresh.freshness.capture();try{await loadAccess();if(!appUser.value)return;const result=await apiJson<Overview>('/goals/overview');if(!Array.isArray(result.goals)||!Array.isArray(result.milestones))throw new Error('Goals unavailable');data.value=result;error.value=false;refresh.freshness.markFresh(version);}catch{error.value=true;}}
onMounted(()=>{void load();});
</script>
<template>
 <section class="home-card home-goals" aria-label="Goals overview">
  <a class="home-card-heading" href="/goals"><h3><AppIcon name="goals" />Goals</h3><AppIcon name="right" :size="18" /></a>
  <template v-if="milestone"><p class="home-goals-title">{{ milestone.name }}</p><p class="home-note">{{ dateLabel(milestone.deadline) }} · {{ daysLabel(milestone.remainingDays) }} · {{ milestone.achieved }}/{{ milestone.total }} achieved</p></template>
  <ul v-if="goals.length" class="home-goals-list"><li v-for="goal in goals" :key="goal.id"><a class="home-goal-link" :href="'/goals?goal='+goal.id"><span class="home-goal-name">{{ goal.name }}<span v-if="goal.achievedAt"> · Achieved</span></span><GoalProgress :goal="goal" compact /></a></li></ul>
  <p v-else class="home-note"><a href="/goals">{{ error?'Goals unavailable · retry':data?.goals.length?'All goals achieved · view goals':'Set your next goals' }}</a></p>
 </section>
</template>
<style scoped>
.home-goals-title {margin:8px 0 4px;font-weight:550;}
.home-goals-list {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;list-style:none;padding:0;margin:12px 0 0;}
.home-goals-list li {min-width:0;}
.home-goal-link {display:block;color:inherit;text-decoration:none;padding-block:4px;}
.home-goal-link:active {opacity:.65;}
.home-goal-name {display:block;margin-bottom:6px;font-size:.875rem;font-weight:500;overflow-wrap:anywhere;}
.home-goal-name>span {color:var(--muted);font-weight:400;}
.home-goals-list :deep(.goal-progress-compact progress){margin-block:6px 2px;}
@container(min-width:780px){.home-goals-list{grid-template-columns:repeat(4,minmax(0,1fr));}}
@container(max-width:400px){.home-goals-list{grid-template-columns:1fr;gap:8px;margin-top:12px;}}
@container(max-width:155px){
  .home-goals-list :deep(.goal-progress-heading){gap:4px;font-size:.75rem;}
  .home-goals-list :deep(.goal-progress-heading strong){white-space:nowrap;}
}
</style>
