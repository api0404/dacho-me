<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import { computed, onMounted, ref, watch } from "vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import { locationUrl, navigate } from "../../shared/navigation";
import { signInUrl } from "../../shared/session";
import { today } from "../nutrition/types";
import { toast } from "../../shared/mobile/toast";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import GoalProgress from "./GoalProgress.vue";
import GoalRow from "./GoalRow.vue";
import GoalChart from "./GoalChart.vue";
import {
  number,
  percent,
  goalsByProximity,
  currentLabel,
  performanceLabel,
  goalUnit,
  targetLabel,
  dateLabel,
  daysLabel,
  type Overview,
  type EvaluatedGoal,
  type GoalVersion,
  type StartDraft,
  enteredStart,
} from "./model";
const data = ref<Overview>(),
  error = ref(""),
  loading = ref(false),
  busy = ref(false),
  editor = ref<"goal" | "milestone" | "">("");
const selected = computed(() =>
  data.value?.goals.find(
    (g) => g.id === locationUrl.value.searchParams.get("goal"),
  ),
);
const selectedId = computed(() => locationUrl.value.searchParams.get("goal"));
const groups = computed(() => {
  const overview = data.value;
  if (!overview) return [];
  const milestones = [...overview.milestones]
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .map((m) => ({
      ...m,
      goals: overview.goals.filter((g) => g.milestone === m.id),
    }));
  const individual = {
    id: "",
    name: "Individual goals",
    deadline: "",
    remainingDays: 0,
    total: 0,
    achieved: 0,
    goals: overview.goals.filter(
      (g) =>
        !g.milestone || !overview.milestones.some((m) => m.id === g.milestone),
    ),
  };
  return [...milestones, individual]
    .filter((m) => m.id || m.goals.length)
    .map((group) => ({
      ...group,
      activeGoals: goalsByProximity(group.goals.filter((g) => !g.achievedAt)),
      achievedGoals: goalsByProximity(
        group.goals.filter((g) => !!g.achievedAt),
      ),
      behind: group.goals.filter(
        (g) => !g.achievedAt && g.schedule?.status === "behind",
      ).length,
    }));
});
const draft = ref({
  id: "",
  name: "",
  type: "body_weight",
  exercise: "",
  target: "",
  targetMax: "",
  reps: "8",
  sets: "3",
  milestone: "",
  deadline: "",
  booking: "",
});
const start = ref<StartDraft>({
  mode: "records",
  day: "",
  value: "",
  reps: "",
});
const edited = computed(() =>
  data.value?.goals.find((goal) => goal.id === draft.value.id),
);
// A saved start belongs to the type and exercise it was measured with.
const keepable = computed(() => {
  const goal = edited.value;
  return goal?.baseline &&
    goal.type === draft.value.type &&
    (goal.type === "body_weight" || goal.exercise === draft.value.exercise)
    ? goal.baseline
    : undefined;
});
watch(keepable, (kept) => {
  if (!kept && start.value.mode === "keep") start.value.mode = "records";
});
const versions = ref<{ goal: string; items: GoalVersion[] }>();
async function loadVersions(event: Event, goal: EvaluatedGoal) {
  if (!(event.target as HTMLDetailsElement).open) return;
  try {
    const { items } = await apiJson<{ items: GoalVersion[] }>(
      "/goals/" + goal.id + "/history",
    );
    versions.value = { goal: goal.id, items };
  } catch (cause) {
    toast(
      cause instanceof Error ? cause.message : "Could not load versions.",
      "error",
    );
  }
}
const milestoneDraft = ref({ id: "", name: "", deadline: "", booking: "" });
const compatible = computed(
  () =>
    data.value?.exercises.filter((e) =>
      draft.value.type === "sets_reps"
        ? e.mode !== "assisted"
        : ["barbell", "dumbbell", "equipment", "weighted"].includes(e.mode),
    ) ?? [],
);
const refresh = useRecordRefresh({
  domains: ["goals"],
  isActive: () => location.pathname.replace(/\/$/, "") === "/goals",
  canRefresh: () => !busy.value && !loading.value,
  load,
});
async function load() {
  if (loading.value) return;
  loading.value = true;
  const version = refresh.freshness.capture();
  error.value = "";
  try {
    await loadAccess();
    if (!appUser.value) {
      location.replace(signInUrl(true));
      return;
    }
    data.value = await apiJson<Overview>("/goals/overview", {
      cache: "no-store",
    });
    refresh.freshness.markFresh(version);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not load goals.";
  } finally {
    loading.value = false;
  }
}
async function run(action: () => Promise<unknown>, message: string) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await action();
    editor.value = "";
    toast(message);
    await load();
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not save your change.";
    toast(error.value, "error");
  } finally {
    busy.value = false;
  }
}
function editGoal(goal?: EvaluatedGoal, milestone = "") {
  draft.value = goal
    ? {
        id: goal.id,
        name: goal.name,
        type: goal.type,
        exercise: goal.exercise,
        target: String(goal.target),
        targetMax: goal.targetMax == null ? "" : String(goal.targetMax),
        reps: String(goal.reps || 8),
        sets: String(goal.sets),
        milestone: goal.milestone ?? "",
        deadline: goal.deadline,
        booking: crypto.randomUUID(),
      }
    : {
        id: "",
        name: "",
        type: data.value?.types[0] ?? "body_weight",
        exercise: "",
        target: "",
        targetMax: "",
        reps: "8",
        sets: "3",
        milestone,
        deadline: "",
        booking: crypto.randomUUID(),
      };
  start.value = {
    mode: goal?.baseline ? "keep" : "records",
    day: today(),
    value: "",
    reps: "",
  };
  editor.value = "goal";
}
function editMilestone(
  milestone?: NonNullable<Overview["milestones"]>[number],
) {
  milestoneDraft.value = {
    id: milestone?.id ?? "",
    name: milestone?.name ?? "",
    deadline: milestone?.deadline ?? "",
    booking: crypto.randomUUID(),
  };
  editor.value = "milestone";
}
function decimal(value: string) {
  return Number(value.replace(",", "."));
}
async function saveGoal() {
  const d = draft.value;
  const { mode } = start.value;
  const baseline = mode === "own" ? enteredStart(start.value, d) : undefined;
  if (mode === "own" && !baseline) {
    error.value = "Complete the starting point.";
    return;
  }
  await run(
    () =>
      apiJson("/goals" + (d.id ? "/" + d.id : ""), {
        method: d.id ? "PUT" : "POST",
        body: JSON.stringify({
          ...d,
          target: decimal(d.target || "0"),
          targetMax: d.targetMax ? decimal(d.targetMax) : null,
          reps: Number(d.reps),
          sets: Number(d.sets),
          ...(baseline && { baseline }),
          ...(mode === "records" &&
            edited.value?.baseline && { baseline: null }),
        }),
      }),
    "Goal saved",
  );
}
async function saveMilestone() {
  const d = milestoneDraft.value;
  await run(
    () =>
      apiJson("/goals/milestones" + (d.id ? "/" + d.id : ""), {
        method: d.id ? "PUT" : "POST",
        body: JSON.stringify(d),
      }),
    "Milestone saved",
  );
}
async function removeGoal(goal: EvaluatedGoal) {
  if (!confirm("Delete " + goal.name + "?")) return;
  await run(
    () => apiJson("/goals/" + goal.id, { method: "DELETE" }),
    "Goal deleted",
  );
  if (selectedId.value === goal.id) navigate("/goals", { replace: true });
}
async function removeMilestone(id: string) {
  if (!confirm("Delete this empty milestone?")) return;
  await run(
    () => apiJson("/goals/milestones/" + id, { method: "DELETE" }),
    "Milestone deleted",
  );
}
const exerciseLabel = (series: string) => {
  const entry = data.value?.exercises.find((e) => e.series === series);
  return entry
    ? `${entry.name} · ${entry.mode}${entry.perSide ? " · per side" : ""}`
    : "Choose an exercise";
};
const typeLabels: Record<string, string> = {
  body_weight: "Body weight",
  weight_reps: "Exercise weight × repetitions",
  sets_reps: "Exercise sets × repetitions",
};
watch(
  () => draft.value.exercise,
  (series) => {
    if (series && !draft.value.name)
      draft.value.name =
        data.value?.exercises.find((e) => e.series === series)?.name ?? "";
  },
);
watch(
  () => draft.value.type,
  (type) => {
    if (type === "body_weight" && !draft.value.name)
      draft.value.name = "Body weight";
  },
);
onMounted(() => {
  void load();
});
</script>
<template>
  <main class="goals-page dashboard-page page-grid site-frame">
    <PageHeader :title="selected?.name || 'Goals'" />
    <div class="page-body dashboard-stack">
      <InlineNotice v-if="error" tone="error"
        >{{ error }}
        <button type="button" @click="load">Retry</button></InlineNotice
      >
      <LoadingSkeleton v-if="!data && loading" label="Loading goals…" />
      <template v-if="data">
        <template v-if="selected">
          <PageToolbar
            ><template #title><a href="/goals">All goals</a></template
            ><button type="button" :disabled="busy" @click="editGoal(selected)">
              Edit goal</button
            ><button
              type="button"
              :disabled="busy"
              @click="removeGoal(selected)"
            >
              Delete
            </button></PageToolbar
          >
          <section class="goal-detail" :aria-label="selected.name">
            <h2 class="goal-detail-name">{{ selected.name }}</h2>
            <div class="dashboard-panel dashboard-inset goal-detail-lead">
              <div class="goal-detail-target">
                <strong>{{ targetLabel(selected) }}</strong><span>{{
                  selected.achievedAt
                    ? "Achieved " + dateLabel(selected.achievedAt)
                    : selected.status === "invalid"
                      ? "Needs configuration"
                      : selected.status === "missing"
                        ? "No compatible records"
                        : selected.status === "outdated"
                          ? "Outdated records"
                          : daysLabel(selected.remainingDays)
                }}</span>
              </div>
              <GoalProgress :goal="selected" />
              <p v-if="!selected.baseline" class="muted">
                Choose Edit goal to set a starting point.
              </p>
            </div>
            <dl class="goal-metrics">
              <div>
                <dt>
                  Baseline ·
                  {{
                    selected.baseline
                      ? dateLabel(selected.baseline.day)
                      : "not recorded"
                  }}
                </dt>
                <dd>
                  {{
                    selected.baseline
                      ? performanceLabel(selected, selected.baseline)
                      : "—"
                  }}
                </dd>
              </div>
              <div>
                <dt>
                  {{ currentLabel(selected) }} ·
                  {{
                    selected.current
                      ? dateLabel(selected.current.day)
                      : "no records"
                  }}
                </dt>
                <dd>
                  {{
                    selected.current
                      ? performanceLabel(selected, selected.current)
                      : "—"
                  }}
                </dd>
              </div>
              <template v-if="selected.type !== 'body_weight'"
                ><div>
                  <dt>Best in last 30 days</dt>
                  <dd>
                    {{
                      selected.recentBest
                        ? performanceLabel(selected, selected.recentBest)
                        : "—"
                    }}
                  </dd>
                  <small v-if="selected.recentBest" class="muted"
                    >{{ dateLabel(selected.recentBest.day) }} ·
                    {{ number(selected.recentBest.value) }}
                    {{ goalUnit(selected) }}</small
                  >
                </div>
                <div>
                  <dt>Latest performance</dt>
                  <dd>
                    {{
                      selected.latest
                        ? performanceLabel(selected, selected.latest)
                        : "—"
                    }}
                  </dd>
                  <small v-if="selected.latest" class="muted">{{
                    dateLabel(selected.latest.day)
                  }}</small>
                </div></template
              >
              <div>
                <dt>Change since baseline</dt>
                <dd>
                  {{ number(selected.actualChange) }} {{ goalUnit(selected) }} ·
                  {{ percent(selected.progress) }}
                </dd>
              </div>
              <div>
                <dt>Current value as a share of the target</dt>
                <dd>{{ percent(selected.proximity) }}</dd>
              </div>
              <div>
                <dt>
                  Required each week until {{ dateLabel(selected.deadline) }}
                </dt>
                <dd>
                  {{ number(selected.requiredWeekly) }}
                  {{ goalUnit(selected) }}/week
                </dd>
              </div>
            </dl>
            <GoalChart :goal="selected" />
            <details class="goal-method muted">
              <summary>Calculation details</summary>
              <p>
                Progress counts from the starting point to the target. The mark
                on the bar and the schedule compare it with a straight line from
                the start to the deadline (±5 percentage points), not with a
                forecast.
              </p>
              <p v-if="selected.type !== 'body_weight'">
                Progress and the share of the target use the best session since
                goal creation (or the latest earlier session if none exists).
                Schedule and required weekly improvement use the best session in
                the last 30 calendar days. Records become outdated after 21 days
                without a compatible session. The chart and underlying sessions
                retain all recorded results.
              </p>
              <p
                v-if="selected.type === 'weight_reps'"
                class="muted goal-method"
              >
                Epley estimates compare sets with different repetitions.
                Achievement requires
                {{ targetLabel(selected) }} in a recorded set.
              </p>
              <p v-if="selected.type === 'sets_reps'" class="muted goal-method">
                Required sets must be completed in the same recorded session.
              </p>
            </details>
            <details
              class="goal-method muted"
              @toggle="loadVersions($event, selected)"
            >
              <summary>Earlier versions</summary>
              <template v-if="versions?.goal === selected.id">
                <p v-if="!versions.items.length">
                  This goal has not been changed.
                </p>
                <ul v-else class="goal-versions">
                  <li
                    v-for="version in versions.items"
                    :key="version.changedAt"
                  >
                    Until {{ dateLabel(version.changedAt.slice(0, 10)) }}:
                    <template v-if="version.definition.name !== selected.name"
                      >{{ version.definition.name }}, </template
                    >{{ targetLabel(version.definition)
                    }}<template v-if="version.definition.deadline">
                      by {{ dateLabel(version.definition.deadline) }}</template
                    >
                  </li>
                </ul>
              </template>
            </details>
            <h2>
              Underlying
              {{
                selected.type === "body_weight" ? "measurements" : "sessions"
              }}
            </h2>
            <ul class="goal-records">
              <li
                v-for="(point, index) in [...selected.records].reverse()"
                :key="point.id + index"
              >
                <a
                  :href="
                    selected.type === 'body_weight'
                      ? '/weight?date=' + point.day
                      : '/training?session=' +
                        encodeURIComponent(point.id) +
                        '#sessions'
                  "
                  ><span>{{ dateLabel(point.day) }}</span
                  ><strong>{{ point.label }}</strong
                  ><span v-if="point.achieved">Target performed</span></a
                >
              </li>
            </ul>
            <p v-if="!selected.records.length" class="muted">
              {{
                selected.exercise || selected.type === "body_weight"
                  ? "No compatible records yet."
                  : "Edit this goal to bind it to a recorded exercise."
              }}
            </p>
          </section>
        </template>
        <p v-else-if="selectedId">
          This goal is unavailable. <a href="/goals">All goals</a>
        </p>
        <template v-else>
          <p v-if="!data.types.length" class="muted">
            Goals require Body or Activity access.
          </p>
          <template v-if="data.types.length">
            <PageToolbar
              ><template #title
                ><span class="muted"
                  >{{ data.goals.filter((g) => g.achievedAt).length }}/{{
                    data.goals.length
                  }}
                  achieved</span
                ></template
              ><button type="button" @click="editMilestone()">
                New milestone</button
              ><button
                type="button"
                class="dashboard-primary"
                @click="editGoal()"
              >
                New goal
              </button></PageToolbar
            >
            <InlineNotice
              v-for="issue in data.errors"
              :key="issue"
              tone="error"
              >{{ issue }}</InlineNotice
            >
            <section
              v-for="group in groups"
              :key="group.id"
              class="goal-group dashboard-panel dashboard-inset"
              :aria-label="group.name"
            >
              <header class="goals-group-heading">
                <div>
                  <h2>{{ group.name }}</h2>
                  <p v-if="group.id">
                    {{ dateLabel(group.deadline) }} ·
                    {{
                      group.total > 0 && group.achieved === group.total
                        ? "Completed"
                        : daysLabel(group.remainingDays)
                    }}
                    · {{ group.achieved }}/{{ group.total }} achieved<template
                      v-if="group.behind"
                    >
                      · {{ group.behind }} behind schedule</template
                    >
                  </p>
                </div>
                <div v-if="group.id" class="goals-group-actions">
                  <button
                    type="button"
                    class="app-icon-button"
                    aria-label="Edit milestone"
                    title="Edit milestone"
                    @click="editMilestone(group)"
                  >
                    <AppIcon name="edit" :size="18" /></button
                  ><button
                    v-if="!group.goals.length"
                    type="button"
                    :disabled="busy"
                    @click="removeMilestone(group.id)"
                  >
                    Delete
                  </button>
                </div>
              </header>
              <ul class="goal-list">
                <li v-for="goal in group.activeGoals" :key="goal.id">
                  <GoalRow :goal="goal" />
                </li>
              </ul>
              <details v-if="group.achievedGoals.length" class="goals-achieved">
                <summary>
                  {{ group.achievedGoals.length }} achieved
                  {{ group.achievedGoals.length === 1 ? "goal" : "goals" }}
                </summary>
                <ul class="goal-list">
                  <li v-for="goal in group.achievedGoals" :key="goal.id">
                    <GoalRow :goal="goal" />
                  </li>
                </ul>
              </details>
              <p v-if="!group.goals.length" class="muted">
                No goals yet.
                <button type="button" @click="editGoal(undefined, group.id)">
                  Add goal
                </button>
              </p>
            </section>
            <p
              v-if="!data.goals.length && !data.milestones.length"
              class="muted"
            >
              No goals yet. Create a goal or milestone to get started.
            </p>
          </template>
        </template>
      </template>
    </div>
    <AppSheet
      :open="editor === 'goal'"
      :title="draft.id ? 'Edit goal' : 'New goal'"
      @close="editor = ''"
    >
      <form class="goal-form" @submit.prevent="saveGoal">
        <fieldset :disabled="busy">
          <label
            >Goal type<select v-model="draft.type" aria-label="Goal type">
              <option v-for="type in data?.types" :key="type" :value="type">
                {{ typeLabels[type] }}
              </option>
            </select></label
          >
          <label v-if="draft.type !== 'body_weight'"
            >Exercise<select
              v-model="draft.exercise"
              aria-label="Exercise"
              required
            >
              <option disabled value="">Choose a recorded exercise</option>
              <option
                v-if="
                  draft.exercise &&
                  !compatible.some((e) => e.series === draft.exercise)
                "
                :value="draft.exercise"
              >
                Unavailable exercise · choose another
              </option>
              <option
                v-for="exercise in compatible"
                :key="exercise.series"
                :value="exercise.series"
              >
                {{ exerciseLabel(exercise.series) }}
              </option>
            </select></label
          >
          <label
            >Name<input v-model.trim="draft.name" maxlength="100" required
          /></label>
          <div class="goal-form-columns">
            <label
              >{{
                draft.type === "body_weight"
                  ? "Target weight (kg)"
                  : draft.type === "sets_reps"
                    ? "Minimum load (kg; 0 = any load)"
                    : "Weight (kg)"
              }}<input
                v-model="draft.target"
                inputmode="decimal"
                :required="draft.type !== 'sets_reps'" /></label
            ><label v-if="draft.type === 'body_weight'"
              >Range maximum (optional)<input
                v-model="draft.targetMax"
                inputmode="decimal" /></label
            ><label v-if="draft.type === 'sets_reps'"
              >Sets<input
                v-model="draft.sets"
                inputmode="numeric"
                required /></label
            ><label v-if="draft.type !== 'body_weight'"
              >Repetitions<input
                v-model="draft.reps"
                inputmode="numeric"
                required
            /></label>
          </div>
          <label
            >Starting point<select
              v-model="start.mode"
              aria-label="Starting point"
            >
              <option v-if="keepable" value="keep">
                {{ keepable.label }}, {{ dateLabel(keepable.day) }}
              </option>
              <option value="records">From my recorded results</option>
              <option value="own">Enter it myself</option>
            </select></label
          >
          <div v-if="start.mode === 'own'" class="goal-form-columns">
            <label v-if="draft.type !== 'sets_reps'"
              >{{
                draft.type === "body_weight"
                  ? "Starting weight (kg)"
                  : "Lifted (kg)"
              }}<input v-model="start.value" inputmode="decimal" required
            /></label>
            <label v-if="draft.type !== 'body_weight'"
              >{{
                draft.type === "sets_reps"
                  ? "Repetitions in each set"
                  : "For repetitions"
              }}<input
                v-model="start.reps"
                :inputmode="draft.type === 'sets_reps' ? 'text' : 'numeric'"
                :placeholder="draft.type === 'sets_reps' ? '8, 7, 6' : ''"
                required
            /></label>
            <label
              >On<DatePicker v-model="start.day" :max="today()" required
            /></label>
          </div>
          <label
            >Milestone<select v-model="draft.milestone" aria-label="Milestone">
              <option value="">Individual goal</option>
              <option
                v-for="milestone in data?.milestones"
                :key="milestone.id"
                :value="milestone.id"
              >
                {{ milestone.name }} · {{ dateLabel(milestone.deadline) }}
              </option>
            </select></label
          ><label v-if="!draft.milestone"
            >Target date<DatePicker v-model="draft.deadline" required
          /></label>
          <InlineNotice v-if="error" tone="error">{{
            error
          }}</InlineNotice><button class="dashboard-primary" type="submit">
            {{ busy ? "Saving…" : "Save goal" }}
          </button>
        </fieldset>
      </form>
    </AppSheet>
    <AppSheet
      :open="editor === 'milestone'"
      :title="milestoneDraft.id ? 'Edit milestone' : 'New milestone'"
      @close="editor = ''"
    >
      <form class="goal-form" @submit.prevent="saveMilestone">
        <fieldset :disabled="busy">
          <label
            >Name<input
              v-model.trim="milestoneDraft.name"
              maxlength="100"
              required /></label
          ><label
            >Target date<DatePicker
              v-model="milestoneDraft.deadline"
              required /></label
          ><InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice
          ><button class="dashboard-primary" type="submit">
            {{ busy ? "Saving…" : "Save milestone" }}
          </button>
        </fieldset>
      </form>
    </AppSheet>
  </main>
</template>
<style>
.goals-page {
  min-width: 0;
}
.goals-page .page-toolbar {
  flex-wrap: nowrap;
}
.goals-page .page-toolbar-title {
  min-inline-size: 0;
  font-size: 0.8rem;
}
.goals-page .page-toolbar-controls {
  flex-wrap: nowrap;
}
@media (max-width: 375px) {
  .goals-page .page-toolbar-controls > button {
    padding-inline: 8px;
    font-size: 0.875rem;
  }
}
.goals-group-heading,
.goal-detail-target {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.goals-group-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.goals-group-heading p,
.goal-row-title > span,
.goal-row > p,
.goal-detail-target > span {
  color: var(--muted);
  font-size: 0.8rem;
}
.goals-page h2 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
}
.goals-page h3 {
  margin: 0;
  font-size: 1rem;
  font-weight: 500;
}
.goals-group-heading {
  align-items: flex-start;
  flex-wrap: nowrap;
  padding: 0 0 10px;
  border-bottom: 1px solid var(--line);
}
.goals-group-heading p {
  margin: 5px 0 0;
}
.goal-list,
.goal-records {
  list-style: none;
  padding: 0;
  margin: 0;
}
.goal-list > li,
.goal-records > li {
  border-bottom: 1px solid var(--line);
}
.goal-list > li:last-child {
  border-bottom: 0;
}
.goal-group + .goal-group {
  margin-top: 12px;
}
.goals-group-heading > div:first-child {
  flex: 1;
}
.goal-list > li:only-child {
  grid-column: 1/-1;
}
.goal-row {
  display: block;
  padding: 14px 0;
  color: var(--text);
  text-decoration: none;
}
.goal-row:hover h3 {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.goal-row:active {
  opacity: 0.65;
}
.goal-row > p {
  margin: 4px 0 0;
}
.goal-row-title {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 2px 12px;
  margin-bottom: 8px;
}
.goal-row-title > span {
  font-variant-numeric: tabular-nums;
}
.goal-row-title > span strong {
  color: var(--text);
  font-size: 0.95rem;
  font-weight: 600;
}
.goals-achieved {
  border-top: 1px solid var(--line);
  margin-top: 8px;
  padding-top: 4px;
}
.goals-achieved > summary {
  min-height: 44px;
  display: list-item;
  align-content: center;
  color: var(--muted);
  font-size: 0.875rem;
  cursor: pointer;
}
@media (max-width: 600px) {
  .goal-row {
    padding: 12px 0;
  }
  .goal-list > li:last-child .goal-row {
    padding-bottom: 2px;
  }
}
.goal-detail {
  min-width: 0;
}
.goal-detail-target {
  margin-bottom: 14px;
}
.goal-detail-target > strong {
  font-size: 1.4rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.goal-detail-lead > .muted {
  margin: 6px 0 0;
  font-size: 0.82rem;
}
.goal-detail .goal-progress-line > strong {
  font-size: 1.9rem;
}
.goal-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  margin-block: 28px;
}
.goal-metrics dt {
  color: var(--muted);
  font-size: 0.8rem;
}
.goal-metrics dd {
  margin: 6px 0 0;
  font-size: 1rem;
  overflow-wrap: anywhere;
}
.goal-method {
  font-size: 0.8rem;
  margin-block: 20px;
}
.goal-versions {
  margin: 8px 0 0;
  padding-left: 18px;
}
.goal-records a {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  justify-content: space-between;
  padding: 14px 0;
  color: var(--text);
  text-decoration: none;
  font-size: 0.875rem;
}
.goal-records a > span {
  color: var(--muted);
}
.goal-form fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 16px;
  min-width: 0;
}
.goal-form label {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.goal-form input,
.goal-form select {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  font-size: 16px;
}
.goal-form-columns {
  display: grid;
  align-items: end;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
@media (min-width: 900px) {
  .goal-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 32px;
  }
  .goal-list > li:nth-last-child(2):nth-child(odd) {
    border-bottom: 0;
  }
}
@media (max-width: 360px) {
  .goal-metrics {
    grid-template-columns: 1fr;
  }
}

.goal-detail-name {
  display: none;
}
.has-mobile-shell .goal-detail-name {
  display: block;
  margin: 0 0 16px;
  font-size: 1.2rem;
}

.goals-group-heading > div {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.goal-row-title h3,
.goal-detail-name {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
</style>
