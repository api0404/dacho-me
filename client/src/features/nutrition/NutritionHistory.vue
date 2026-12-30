<script setup lang="ts">
import { computed } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import {
  completenessLabel,
  formatDay,
  intakeAverages,
  isCompleted,
  kcal,
  type Summary,
} from "./types";

const props = defineProps<{
  history?: Summary[];
  loading: boolean;
  historyDays: number;
  /** Missing until the account's own target has loaded. */
  calorieGoal?: number;
}>();
const emit = defineEmits<{
  selectDay: [day: string];
  dayOptions: [day: string];
}>();

const tracked = computed(
  () => props.history?.filter((day) => day.count > 0) ?? [],
);
const averages = computed(() => intakeAverages(props.history ?? []));
const goalFor = (day: Summary) => day.targets?.kcal ?? props.calorieGoal;
/** One target for the whole range, or undefined when it changed in between. */
const singleGoal = computed(() => {
  const values = new Set((props.history ?? []).map(goalFor));
  return values.size === 1 ? [...values][0] : undefined;
});
const historyBarMax = computed(() =>
  Math.max(
    1,
    ...(props.history ?? []).map((day) => goalFor(day) ?? 0),
    ...tracked.value.map((day) => day.totals.kcal ?? 0),
  ),
);
const over = (day: Summary) => {
  const goal = goalFor(day);
  return goal != null && day.totals.kcal != null
    ? Math.max(0, day.totals.kcal - goal)
    : 0;
};
const historyBarWidth = (kcal: number) =>
  (Math.max(0, kcal) / historyBarMax.value) * 100 + "%";
</script>

<template>
  <section class="page-section-flush" aria-label="Nutrition history">
    <LoadingSkeleton v-if="loading && !history" label="Loading history…" />
    <template v-if="history">
      <div class="nutrition-history-summary">
        <div class="dashboard-stat nutrition-history-primary">
          <span>Daily average</span>
          <strong>{{ kcal(averages.completed) }} kcal</strong>
          <div class="nutrition-history-meta">
            <small
              >{{ averages.completedCount }}
              {{ averages.completedCount === 1 ? "day" : "days" }}
              included</small
            >
            <small class="nutrition-history-coverage">
              <span>Data coverage</span>
              <b>{{ tracked.length }} / {{ historyDays }}</b>
            </small>
          </div>
          <div v-if="averages.partialCount" class="nutrition-history-logged">
            <div>
              <span>All logged days</span>
              <b>{{ kcal(averages.logged) }} kcal</b>
            </div>
            <small>{{ averages.partialCount }} excluded from average</small>
          </div>
        </div>
      </div>
      <div class="dashboard-panel dashboard-inset nutrition-history-days">
        <p v-if="calorieGoal != null" class="nutrition-history-key">
          <span class="nutrition-goal-key" aria-hidden="true"></span>
          {{
            singleGoal != null
              ? `Goal · ${kcal(singleGoal)} kcal/day`
              : "Goal on that day"
          }}
          <span class="nutrition-over-key" aria-hidden="true"></span> Above goal
        </p>

        <ul class="nutrition-list">
          <li
            v-for="item in history"
            :key="item.day"
            class="nutrition-history-item"
            :class="{ 'is-untracked': !item.count }"
          >
            <button
              class="nutrition-history-row"
              type="button"
              @click="emit('selectDay', item.day)"
            >
              <span
                ><strong>{{ formatDay(item.day) }}</strong
                ><small v-if="item.count && !isCompleted(item)">{{
                  completenessLabel(item)
                }}</small></span
              >
              <span
                v-if="item.totals.kcal !== null"
                class="nutrition-history-bar"
                aria-hidden="true"
              >
                <span
                  class="nutrition-history-fill"
                  :style="{
                    width: historyBarWidth(item.totals.kcal - over(item)),
                  }"
                ></span>
                <span
                  v-if="over(item)"
                  class="nutrition-history-over"
                  :style="{
                    width: historyBarWidth(over(item)),
                  }"
                ></span>
                <span
                  v-if="goalFor(item) != null"
                  class="nutrition-history-goal"
                  :style="{ left: historyBarWidth(goalFor(item)!) }"
                ></span>
              </span>
              <span v-else></span>
              <span
                >{{
                  !item.count
                    ? completenessLabel(item)
                    : item.totals.kcal === null
                      ? "—"
                      : kcal(item.totals.kcal) + " kcal"
                }}
                <small
                  v-if="
                    item.totals.kcal !== null &&
                    item.totals.kcal === goalFor(item)
                  "
                  >Goal reached</small
                >
                <small v-else-if="over(item)"
                  >+{{ kcal(over(item)) }} kcal over</small
                >
              </span>
            </button>
            <button
              v-if="item.count"
              type="button"
              class="nutrition-entry-more"
              aria-haspopup="dialog"
              :aria-label="'Day options for ' + formatDay(item.day)"
              @click="emit('dayOptions', item.day)"
            >
              <AppIcon name="more" :size="18" />
            </button>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>
