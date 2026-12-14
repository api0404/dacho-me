<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import GoalProgress from "./GoalProgress.vue";
import {
  dateLabel,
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
function currentValue(goal: EvaluatedGoal) {
  if (!goal.current) return "—";
  return goal.type === "body_weight"
    ? number(goal.current.value, 2) + " kg"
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
  <section class="home-card home-goals" aria-label="Goals overview">
    <div class="home-goals-header">
      <a class="home-card-heading" href="/goals"
        ><h3><AppIcon name="goals" />Goals</h3></a
      >
      <span v-if="milestone"
        >{{ dateLabel(milestone.deadline) }} ·
        {{ daysLabel(milestone.remainingDays) }}</span
      >
    </div>
    <div v-if="milestone" class="home-goals-milestone">
      <p>{{ milestone.name }}</p>
      <span>{{ milestone.achieved }} of {{ milestone.total }} achieved</span>
    </div>
    <ul v-if="goals.length" class="home-goals-list">
      <li v-for="goal in goals" :key="goal.id">
        <a class="home-goal-link" :href="'/goals?goal=' + goal.id">
          <span class="home-goal-name">{{ goal.name }}</span>
          <strong class="home-goal-performance">{{
            currentValue(goal)
          }}</strong>
          <GoalProgress :goal="goal" compact />
        </a>
      </li>
    </ul>
    <p v-else class="home-note">
      <a href="/goals">{{
        error
          ? "Goals unavailable · retry"
          : data?.goals.length
            ? "All goals achieved · view goals"
            : "Set your next goals"
      }}</a>
    </p>
  </section>
</template>
<style scoped>
.home-goals-header,
.home-goals-milestone {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 12px;
}
.home-goals-header .home-card-heading {
  margin: 0;
  min-height: 36px;
}
.home-goals-header span,
.home-goals-milestone span {
  color: var(--muted);
  font-size: 0.8rem;
}
.home-goals-milestone p {
  margin: 4px 0;
  font-size: 1.13rem;
  font-weight: 600;
}
.home-goals-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: clamp(12px, 4cqi, 24px);
  list-style: none;
  padding: 0;
  margin: 10px 0 0;
  flex: 1;
  grid-auto-rows: minmax(min-content, 1fr);
}
.home-goals-list li {
  min-width: 0;
  border-top: 1px solid var(--line);
}
.home-goal-link {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  padding: 10px 0;
  color: inherit;
  text-decoration: none;
}
.home-goal-link:is(:hover, :focus-visible) .home-goal-name {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.home-goal-link:active {
  opacity: 0.65;
}
.home-goal-name {
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
.home-goal-performance {
  margin-block: 7px;
  font-size: var(--home-text-hero-size, 1.2rem);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.home-goals-list :deep(.goal-progress) {
  margin-block-start: auto;
}
.home-goals-list :deep(.goal-progress-heading) {
  gap: 4px;
  font-size: 0.8rem;
}
.home-goals-list :deep(.goal-progress-heading strong) {
  white-space: nowrap;
  font-size: 0.75rem;
}
.home-goals-list :deep(.goal-progress-compact progress) {
  height: 4px;
  margin-block: 6px 2px;
  accent-color: var(--home-trend-ink);
}
.home-goals-list :deep(progress::-webkit-progress-value) {
  background: var(--home-trend-ink);
}
.home-goals-list :deep(progress::-moz-progress-bar) {
  background: var(--home-trend-ink);
}
@container (max-width:245px) {
  .home-goals-list {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container (max-width:335px) {
  .home-goals-list :deep(.goal-progress-heading) {
    font-size: 0.72rem;
  }
}
</style>
