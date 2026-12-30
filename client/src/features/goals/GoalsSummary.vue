<script setup lang="ts">
import WidgetCard from "../home/WidgetCard.vue";
import WidgetProgress from "../home/WidgetProgress.vue";
import WidgetState from "../home/WidgetState.vue";
import { percent, targetLabel } from "./model";
import { computed, onMounted, ref } from "vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import {
  daysLabel,
  goalsByProximity,
  number,
  performanceLabel,
  type EvaluatedGoal,
  type Overview,
} from "./model";
const data = ref<Overview>(),
  error = ref(false);
const milestone = computed(
  () =>
    data.value?.milestones
      .filter((m) => m.total > m.achieved)
      .sort(
        (a, b) =>
          (a.remainingDays < 0 ? 1 : 0) - (b.remainingDays < 0 ? 1 : 0) ||
          Math.abs(a.remainingDays) - Math.abs(b.remainingDays),
      )[0],
);
const goals = computed(() =>
  goalsByProximity(
    data.value?.goals.filter(
      (g) =>
        (!milestone.value || g.milestone === milestone.value.id) &&
        !g.achievedAt,
    ) ?? [],
  ).slice(0, 4),
);
const progress = (goal: EvaluatedGoal) =>
  goal.progress == null
    ? null
    : Math.round(Math.max(0, Math.min(100, goal.progress)));
function currentValue(goal: EvaluatedGoal) {
  if (!goal.current) return "—";
  return goal.type === "body_weight"
    ? goal.current.value.toLocaleString(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })
    : performanceLabel(goal, goal.current);
}
const refresh = useRecordRefresh({
  domains: ["goals"],
  isActive: () => location.pathname.replace(/\/$/, "") === "/home",
  load,
});
async function load() {
  const version = refresh.freshness.capture();
  try {
    await loadAccess();
    if (!appUser.value) return;
    const result = await apiJson<Overview>("/goals/overview");
    if (!Array.isArray(result.goals) || !Array.isArray(result.milestones))
      throw new Error("Goals unavailable");
    data.value = result;
    error.value = false;
    refresh.freshness.markFresh(version);
  } catch {
    error.value = true;
  }
}
onMounted(() => {
  void load();
});
</script>
<template>
  <WidgetCard
    tag="section"
    :title="milestone?.name ?? 'Goals'"
    icon="goals"
    href="/goals"
    class="home-goals"
    aria-label="Goals overview"
    :context="milestone ? daysLabel(milestone.remainingDays) : undefined"
    :refresh-error="
      error && data
        ? 'Could not refresh goals. Showing loaded data.'
        : undefined
    "
    @retry="load"
  >
    <ul v-if="goals.length" class="home-goals-list">
      <li v-for="goal in goals" :key="goal.id">
        <a class="home-goal-link" :href="'/goals?goal=' + goal.id">
          <span class="home-goal-name">{{ goal.name }}</span>
          <span class="home-goal-value"
            ><strong>{{ currentValue(goal) }}</strong> /
            {{ targetLabel(goal) }}</span
          >
          <span v-if="progress(goal) != null" class="home-goal-progress">
            <WidgetProgress
              :value="progress(goal)! / 100"
              :label="goal.name + ' progress since the start'"
            />
            <span>{{ percent(progress(goal)) }}</span>
          </span>
        </a>
      </li>
    </ul>
    <WidgetState
      v-else-if="error && !data"
      title="Goals unavailable"
      icon="warning"
      action="Retry"
      @action="load"
    />
    <p v-else class="home-note">
      <a href="/goals">{{
        data?.goals.length
          ? "All goals achieved · view goals"
          : "Set your next goals"
      }}</a>
    </p>
  </WidgetCard>
</template>
<style scoped>
.home-goals-list {
  display: grid;
  gap: var(--home-space-md) var(--home-space-lg);
  list-style: none;
  margin: 0;
  padding: 0;
}
.home-goal-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 4px 12px;
  color: inherit;
  text-decoration: none;
}
.home-goal-link:is(:hover, :focus-visible) .home-goal-name {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.home-goal-name {
  font-size: 0.92rem;
}
.home-goal-value {
  color: var(--muted);
  font-size: var(--home-label-size);
  font-variant-numeric: tabular-nums;
}
.home-goal-value strong {
  color: var(--text);
  font-size: 0.95rem;
  font-weight: 600;
}
.home-goal-progress {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 10px;
}
.home-goal-progress > span {
  min-width: 2.4em;
  color: var(--muted);
  font-size: var(--home-label-size);
  text-align: end;
  font-variant-numeric: tabular-nums;
}
@container (min-width: 640px) {
  .home-goals-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (max-width: 300px) {
  .home-goal-link {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
