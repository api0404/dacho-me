<script setup lang="ts">
import WidgetCard from "../home/WidgetCard.vue";
import WidgetMetric from "../home/WidgetMetric.vue";
import WidgetProgress from "../home/WidgetProgress.vue";
import WidgetState from "../home/WidgetState.vue";
import { percent, targetLabel } from "./model";
import { computed, onMounted, ref } from "vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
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
  <WidgetCard
    tag="section"
    title="Goals"
    icon="goals"
    href="/goals"
    class="home-goals"
    aria-label="Goals overview"
    :context="
      milestone
        ? dateLabel(milestone.deadline) +
          ' · ' +
          daysLabel(milestone.remainingDays)
        : undefined
    "
    :refresh-error="
      error && data
        ? 'Could not refresh goals. Showing loaded data.'
        : undefined
    "
    @retry="load"
  >
    <div v-if="milestone" class="home-goals-milestone">
      <p>{{ milestone.name }}</p>
      <span>{{ milestone.achieved }} of {{ milestone.total }} achieved</span>
    </div>
    <ul v-if="goals.length" class="home-goals-list">
      <li v-for="goal in goals" :key="goal.id">
        <a class="home-goal-link" :href="'/goals?goal=' + goal.id">
          <WidgetMetric
            :label="goal.name"
            :value="currentValue(goal)"
            compact
          />
          <div class="widget-goal-progress">
            <div class="widget-progress-label">
              <span>Target · {{ targetLabel(goal) }}</span
              ><strong>{{ percent(goal.proximity) }}</strong>
            </div>
            <WidgetProgress
              v-if="goal.proximity != null"
              :value="goal.proximity / 100"
              :label="goal.name + ' target proximity'"
            />
          </div>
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
.home-goals-milestone {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--home-space-sm);
}
.home-goals-milestone p {
  margin: 0;
  font-size: var(--home-text-hero-size);
  font-weight: 550;
}
.home-goals-milestone span {
  color: var(--muted);
  font-size: var(--home-secondary-size);
}
.home-goals-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  align-items: start;
  gap: var(--home-space-md) var(--home-space-lg);
  list-style: none;
  margin: 0;
  padding: 0;
}
.home-goals-list li {
  min-width: 0;
  border-top: 1px solid var(--line);
  padding-block-start: var(--home-space-sm);
}
.home-goal-link {
  display: flex;
  flex-direction: column;
  gap: var(--home-space-sm);
  min-width: 0;
  color: inherit;
  text-decoration: none;
}
.home-goal-link:is(:hover, :focus-visible) :deep(.widget-metric-label) {
  text-decoration: underline;
  text-underline-offset: 3px;
}

@container (max-width:245px) {
  .home-goals-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .widget-progress-label {
    flex-wrap: wrap;
    gap: 4px;
  }
  .widget-progress-label strong {
    flex: none;
    white-space: nowrap;
    margin-inline-start: auto;
  }
}
@container (max-width:155px) {
  .home-goals :deep(.home-card-heading) {
    display: block;
    position: relative;
  }
  .home-goals :deep(.home-card-heading h3) {
    min-height: 0;
    white-space: nowrap;
    width: 100%;
  }
  .home-goals :deep(.widget-heading-context) {
    display: block;
    margin-block-start: 4px;
    text-align: start;
  }
}
</style>
