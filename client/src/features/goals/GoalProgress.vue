<script setup lang="ts">
import type { EvaluatedGoal } from './model';
import { percent, targetLabel } from './model';
withDefaults(defineProps<{ goal:EvaluatedGoal; compact?:boolean }>(),{compact:false});
</script>
<template>
 <div class="goal-progress" :class="{ 'goal-progress-compact': compact }">
  <div class="goal-progress-heading"><span>{{ targetLabel(goal) }}</span><strong>{{ percent(goal.proximity) }}<span v-if="goal.type==='weight_reps'" class="goal-percent-unit"> e1RM</span></strong></div>
  <progress :value="goal.proximity ?? 0" max="100" :aria-label="goal.name + ' target proximity'"></progress>
  <small v-if="!compact">{{ goal.type==='weight_reps'?'Strength proximity':'Target proximity' }}<span v-if="goal.progress != null"> · {{ percent(goal.progress) }} of the change from baseline</span></small>
 </div>
</template>
<style>
.goal-progress {min-width:0;}
.goal-progress-heading {display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:.875rem;}
.goal-progress-heading strong {font-variant-numeric:tabular-nums;font-weight:500;}
.goal-progress progress {appearance:none;display:block;width:100%;height:12px;border:0;border-radius:6px;margin:12px 0;background:var(--line);accent-color:var(--text);}
.goal-progress progress::-webkit-progress-bar {background:var(--line);border-radius:6px;}
.goal-progress progress::-webkit-progress-value {background:var(--text);border-radius:6px;}
.goal-progress progress::-moz-progress-bar {background:var(--text);border-radius:6px;}
.goal-progress-compact progress {height:8px;margin-block:9px;}
.goal-percent-unit {color:var(--muted);font-size:.75rem;}
.goal-progress small {display:block;color:var(--muted);font-size:.75rem;}
</style>
