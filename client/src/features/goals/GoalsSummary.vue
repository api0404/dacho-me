<script setup lang="ts">
import { computed,onMounted,onUnmounted,ref } from 'vue';
import { apiJson } from '../../shared/api';
import { appUser,loadAccess } from '../../shared/mobile/access';
import AppIcon from '../../shared/mobile/AppIcon.vue';
import GoalProgress from './GoalProgress.vue';
import { dateLabel, daysLabel, type Overview } from './model';
const data=ref<Overview>(),error=ref(false);
const milestone=computed(()=>data.value?.milestones.filter(m=>m.total>m.achieved).sort((a,b)=>(a.remainingDays<0?1:0)-(b.remainingDays<0?1:0)||Math.abs(a.remainingDays)-Math.abs(b.remainingDays))[0]);
const goals=computed(()=>data.value?.goals.filter(g=>milestone.value?g.milestone===milestone.value.id:!g.achievedAt).slice(0,4)??[]);
async function load(){try{await loadAccess();if(!appUser.value)return;const result=await apiJson<Overview>('/goals/overview');if(!Array.isArray(result.goals)||!Array.isArray(result.milestones))throw new Error('Goals unavailable');data.value=result;error.value=false;}catch{error.value=true;}}
function changed(event:Event){const path=(event as CustomEvent).detail?.path;if(!path||/goals|training|weight|boostcamp/.test(path))void load();}
onMounted(()=>{void load();window.addEventListener('dacho:data-changed',changed);window.addEventListener('dacho:resume',load);window.addEventListener('dacho:clear-records',load);});
onUnmounted(()=>{window.removeEventListener('dacho:data-changed',changed);window.removeEventListener('dacho:resume',load);window.removeEventListener('dacho:clear-records',load);});
</script>
<template>
 <section class="home-card home-goals" aria-label="Goals overview">
  <header class="home-card-heading"><a href="/goals"><AppIcon name="goals" :size="18" /><strong>Goals</strong><AppIcon name="right" :size="16" /></a></header>
  <template v-if="milestone"><p class="home-goals-title">{{ milestone.name }}</p><p class="home-note">{{ dateLabel(milestone.deadline) }} · {{ daysLabel(milestone.remainingDays) }} · {{ milestone.achieved }}/{{ milestone.total }} achieved</p></template>
  <ul v-if="goals.length" class="home-goals-list"><li v-for="goal in goals" :key="goal.id"><a :href="'/goals?goal='+goal.id">{{ goal.name }}<span v-if="goal.achievedAt"> · Achieved</span></a><GoalProgress :goal="goal" compact /></li></ul>
  <p v-else class="home-note"><a href="/goals">{{ error?'Goals unavailable · retry':data?.goals.length?'All goals achieved · view goals':'Set your next goals' }}</a></p>
 </section>
</template>
<style scoped>
.home-goals {margin-block:16px;}
.home-goals-title {margin:12px 0 4px;font-weight:500;}
.home-goals-list {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px;list-style:none;padding:0;margin:16px 0 0;}
.home-goals-list li {min-width:0;}
.home-goals-list li>a {display:block;margin-bottom:6px;font-size:.875rem;overflow-wrap:anywhere;}
.home-goals-list li>a>span {color:var(--muted);}
@media(max-width:440px){.home-goals-list{grid-template-columns:1fr;gap:14px;}}
</style>
