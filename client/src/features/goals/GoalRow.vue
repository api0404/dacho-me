<script setup lang="ts">
import GoalProgress from "./GoalProgress.vue";
import {
  currentLabel,
  dateLabel,
  goalUnit,
  number,
  performanceLabel,
  type EvaluatedGoal,
} from "./model";
defineProps<{ goal: EvaluatedGoal }>();
</script>
<template>
  <a :href="'/goals?goal=' + goal.id" class="goal-row">
    <div class="goal-row-title">
      <h3>{{ goal.name }}</h3>
      <span v-if="goal.status !== 'active'">{{
        goal.status === "invalid"
          ? "Needs configuration"
          : goal.achievedAt
            ? "Achieved"
            : goal.stale
              ? "Outdated"
              : !goal.current
                ? "No records"
                : "Overdue"
      }}</span>
    </div>
    <p>
      {{ currentLabel(goal) }} · {{ performanceLabel(goal, goal.current)
      }}<span v-if="goal.current"> · {{ dateLabel(goal.current.day) }}</span>
    </p>
    <GoalProgress :goal="goal" />
    <p class="goal-weekly">
      Required: {{ number(goal.requiredWeekly) }} {{ goalUnit(goal) }}/week
    </p>
  </a>
</template>
