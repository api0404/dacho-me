<script setup lang="ts">
import type { EvaluatedGoal } from "./model";
import { percent, targetLabel, scheduleLabels } from "./model";
withDefaults(defineProps<{ goal: EvaluatedGoal; compact?: boolean }>(), {
  compact: false,
});
</script>
<template>
  <div class="goal-progress" :class="{ 'goal-progress-compact': compact }">
    <div class="goal-progress-heading">
      <span>Target · {{ targetLabel(goal) }}</span
      ><strong>{{ percent(goal.proximity) }}</strong>
    </div>
    <progress
      :value="goal.proximity ?? 0"
      max="100"
      :aria-label="goal.name + ' target proximity'"
      :aria-valuetext="
        goal.proximity == null ? 'No data' : percent(goal.proximity)
      "
    ></progress>
    <template v-if="!compact">
      <small
        >Target proximity<template v-if="goal.type === 'weight_reps'">
          · estimated strength</template
        ><template v-if="goal.type !== 'body_weight'">
          ·
          {{
            goal.bestSinceStart ? "best since start" : "latest available"
          }}</template
        ></small
      >
      <div class="goal-progress-heading goal-baseline-heading">
        <span>Since start</span><strong>{{ percent(goal.progress) }}</strong>
      </div>
      <progress
        class="goal-baseline-bar"
        :value="Math.max(0, Math.min(100, goal.progress ?? 0))"
        max="100"
        :aria-label="goal.name + ' progress since baseline'"
        :aria-valuetext="
          goal.progress == null
            ? 'No baseline comparison available'
            : percent(goal.progress)
        "
      ></progress>
      <div class="goal-schedule">
        <span>{{
          scheduleLabels[goal.schedule?.status ?? "insufficient"]
        }}</span
        ><small v-if="goal.schedule?.expectedProgress != null"
          >{{ percent(goal.schedule.expectedProgress) }} expected today</small
        >
      </div>
    </template>
  </div>
</template>
<style>
.goal-progress {
  min-width: 0;
}
.goal-progress-heading {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  font-size: 0.875rem;
}
.goal-progress-heading strong {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}
.goal-progress progress {
  appearance: none;
  display: block;
  width: 100%;
  height: 12px;
  border: 0;
  border-radius: 6px;
  margin: 12px 0;
  background: var(--line);
  accent-color: var(--accent);
}
.goal-progress progress::-webkit-progress-bar {
  background: var(--line);
  border-radius: 6px;
}
.goal-progress progress::-webkit-progress-value {
  background: var(--accent);
  border-radius: 6px;
}
.goal-progress progress::-moz-progress-bar {
  background: var(--accent);
  border-radius: 6px;
}
.goal-progress-compact progress {
  height: 8px;
  margin-block: 9px;
}
.goal-percent-unit {
  color: var(--muted);
  font-size: 0.75rem;
}
.goal-progress small {
  display: block;
  color: var(--muted);
  font-size: 0.75rem;
}
.goal-baseline-heading {
  margin-top: 8px;
  font-size: 0.75rem;
  color: var(--muted);
}
.goal-progress .goal-baseline-bar {
  height: 4px;
  margin-block: 5px 8px;
}
.goal-schedule {
  display: flex;
  justify-content: space-between;
  gap: 4px 12px;
  flex-wrap: wrap;
  font-size: 0.75rem;
  color: var(--muted);
}
</style>
