<script setup lang="ts">
import { computed } from "vue";
import GoalProgress from "./GoalProgress.vue";
import {
  currentLabel,
  currentValue,
  dateLabel,
  goalUnit,
  number,
  targetLabel,
  type EvaluatedGoal,
} from "./model";
const props = defineProps<{ goal: EvaluatedGoal }>();
const status = computed(() => {
  const goal = props.goal;
  if (goal.status === "invalid") return "Needs configuration";
  if (goal.achievedAt) return "Achieved " + dateLabel(goal.achievedAt);
  if (!goal.current) return "No records yet";
  if (goal.stale) return "Outdated";
  return goal.status === "active" ? "" : "Overdue";
});
const details = computed(() => {
  const goal = props.goal;
  return [
    status.value,
    goal.current && `${currentLabel(goal)} · ${dateLabel(goal.current.day)}`,
    !goal.achievedAt &&
      goal.requiredWeekly != null &&
      `${number(goal.requiredWeekly)} ${goalUnit(goal)}/week needed`,
  ]
    .filter(Boolean)
    .join(" · ");
});
</script>
<template>
  <a :href="'/goals?goal=' + goal.id" class="goal-row">
    <div class="goal-row-title">
      <h3>{{ goal.name }}</h3>
      <span
        ><strong>{{ currentValue(goal) }}</strong> /
        {{ targetLabel(goal) }}</span
      >
    </div>
    <GoalProgress v-if="!goal.achievedAt" :goal="goal" />
    <p v-if="details">{{ details }}</p>
  </a>
</template>
