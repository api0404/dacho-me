<script setup lang="ts">
import { computed } from "vue";
import WidgetProgress from "../home/WidgetProgress.vue";
import type { EvaluatedGoal } from "./model";
import {
  percent,
  remainingLabel,
  scheduleLabels,
  shownProgress,
} from "./model";
/** Progress since the start, as on Home, with today's expected progress on the same bar. */
const props = defineProps<{ goal: EvaluatedGoal }>();
const progress = computed(() => shownProgress(props.goal));
const expected = computed(() =>
  progress.value == null || props.goal.achievedAt
    ? null
    : (props.goal.schedule?.expectedProgress ?? null),
);
</script>
<template>
  <div class="goal-progress">
    <div v-if="progress != null" class="goal-progress-line">
      <span class="goal-progress-track">
        <WidgetProgress
          :value="progress / 100"
          :label="
            goal.name +
            ' progress since the start' +
            (expected == null
              ? ''
              : ', ' + percent(expected) + ' expected today')
          "
        /><i
          v-if="expected != null"
          class="goal-progress-expected"
          :style="{ left: expected + '%' }"
          aria-hidden="true"
        ></i>
      </span>
      <strong>{{ percent(progress) }}</strong>
    </div>
    <p v-else-if="goal.current">
      No starting point recorded, so progress cannot be measured yet.
    </p>
    <p v-if="goal.current && !goal.achievedAt" class="goal-schedule">
      <span
        ><b>{{ remainingLabel(goal) }}</b></span
      >
      <span v-if="expected != null"
        ><i class="goal-progress-key" aria-hidden="true"></i
        >{{ percent(expected) }} expected today ·
        {{ scheduleLabels[goal.schedule.status] }}</span
      >
      <span v-else-if="progress != null">{{
        scheduleLabels[goal.schedule?.status ?? "insufficient"]
      }}</span>
    </p>
  </div>
</template>
<style>
.goal-progress {
  --home-track-size: 12px;
  min-width: 0;
  color: var(--muted);
  font-size: 0.82rem;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.goal-progress .widget-progress,
.goal-progress .widget-progress::-webkit-progress-value {
  border-radius: 6px;
}
.goal-progress-line {
  display: flex;
  align-items: center;
  gap: 12px;
}
.goal-progress-track {
  position: relative;
  flex: 1;
  min-width: 0;
}
.goal-progress-line > strong {
  min-width: 2.6em;
  color: var(--text);
  font-size: 1.15rem;
  font-weight: 600;
  letter-spacing: -0.02em;
  text-align: end;
}
/* The same marker as the daily goal in Nutrition → History. */
.goal-progress-expected,
.goal-progress-key {
  width: 2px;
  background: var(--text);
}
.goal-progress-expected {
  position: absolute;
  inset-block: -3px;
  transform: translateX(-50%);
  box-shadow: 0 0 0 1px var(--panel);
}
.goal-progress-key {
  display: inline-block;
  height: 0.75em;
  margin-inline-end: 6px;
  vertical-align: -1px;
}
.goal-progress > p {
  margin: 0;
}
.goal-progress > .goal-schedule {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 16px;
  margin-top: 6px;
}
.goal-schedule b {
  color: var(--text);
  font-weight: 550;
}
</style>
