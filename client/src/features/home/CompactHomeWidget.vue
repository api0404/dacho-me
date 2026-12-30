<script setup lang="ts">
import WidgetCard from "./WidgetCard.vue";
import WidgetStatGrid from "./WidgetStatGrid.vue";
import WidgetAction from "./WidgetAction.vue";
import { computed } from "vue";
import type { HomeCard } from "./layout";
import { widgetDefinition } from "./widgetRegistry";
import type { WidgetView } from "./widgetModels";
import WidgetMetric from "./WidgetMetric.vue";
import WidgetSparkline from "./WidgetSparkline.vue";
import WidgetDistribution from "./WidgetDistribution.vue";
import WidgetRankList from "./WidgetRankList.vue";
import WidgetRecordList from "./WidgetRecordList.vue";
import WidgetCoverage from "./WidgetCoverage.vue";
import WidgetState from "./WidgetState.vue";
import WidgetTimeline from "./WidgetTimeline.vue";
import WidgetPlaceDay from "./WidgetPlaceDay.vue";
const props = defineProps<{
  card: HomeCard;
  view: WidgetView;
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ configure: []; retry: [] }>();
const definition = computed(() => widgetDefinition(props.card.type)!);
const trend = computed(() =>
  ["strength", "measurements", "saved-metric"].includes(props.card.type),
);
const distribution = computed(() =>
  ["activity-breakdown", "place-time", "screen-time"].includes(props.card.type),
);
const chartAvailable = computed(
  () =>
    (props.view.chart ?? []).filter((v) => v != null && Number.isFinite(v))
      .length >= 2,
);
const populated = computed(
  () =>
    !!(
      (props.view.value && props.view.value !== "—") ||
      props.view.rows?.length ||
      props.view.timeline?.length ||
      props.view.segments?.length ||
      props.view.coverage?.length ||
      chartAvailable.value
    ),
);
const needsSetup = computed(
  () => !!definition.value.selection && !props.card.selection,
);
const rows = computed(() => props.view.rows ?? []);
const headerContext = computed(() =>
  [
    "top-apps",
    "meals",
    "journal-history",
    "coverage",
    "milestones",
    "adherence",
  ].includes(props.card.type)
    ? props.view.context
    : undefined,
);
/* These explain the values in the body instead of below it. */
const footnote = computed(() =>
  props.card.type === "strength" ? undefined : props.view.note,
);
const link = computed(() => props.view.href || definition.value.href);
</script>
<template>
  <WidgetCard
    :title="view.title ?? card.label"
    :icon="card.type === 'strength' && view.title ? undefined : definition.icon"
    :href="link"
    :context="headerContext"
    class="home-designed-widget"
    :class="'home-widget-' + card.type"
    :data-width="card.width"
    :aria-busy="loading || undefined"
    :refresh-error="
      !needsSetup && populated ? view.failure || error : undefined
    "
    :refresh-busy="loading"
    @retry="emit('retry')"
  >
    <WidgetState
      v-if="needsSetup"
      :title="'Choose ' + definition.selection?.toLowerCase()"
      description="Select what this widget should display."
      icon="settings"
      action="Configure widget"
      @action="emit('configure')"
    />
    <WidgetState
      v-else-if="loading && !populated"
      title="Loading…"
      icon="loading"
    />
    <WidgetState
      v-else-if="(error || view.failure) && !populated"
      title="Unable to refresh"
      :description="view.failure || error || 'No current data is available.'"
      icon="warning"
      action="Retry"
      @action="emit('retry')"
    />
    <WidgetState
      v-else-if="card.type === 'insight' && !populated"
      title="No ranked insights yet"
      description="More paired observations are needed for a reliable association."
      icon="analysis"
    />
    <WidgetState
      v-else-if="trend && !populated"
      title="No recorded values"
      :description="view.detail"
      icon="history"
    />
    <template v-else>
      <!-- Time distributions: a single proportional strip and a readable legend. -->
      <div
        v-if="distribution"
        class="widget-body widget-distribution-body"
        :class="{ 'widget-screen': card.type === 'screen-time' }"
      >
        <WidgetMetric
          :value="view.value"
          :label="view.detail"
          :context="view.context"
        />
        <WidgetDistribution
          v-if="view.segments?.length"
          :segments="view.segments"
        />
        <dl v-if="rows.length" class="widget-facts widget-facts-end">
          <div v-for="row in rows" :key="row.label">
            <dt>{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </div>
        </dl>
      </div>
      <!-- Application ranking has no unrelated oversized total on the left. -->
      <div
        v-else-if="card.type === 'top-apps'"
        class="widget-body widget-ranking"
      >
        <WidgetRankList v-if="rows.length" :rows="rows" />
        <p v-else class="widget-empty">No recorded applications.</p>
      </div>
      <!-- Series widgets share the chart primitives but keep their own measurement and period. -->
      <div v-else-if="trend" class="widget-body widget-trend">
        <WidgetMetric
          :value="view.value"
          :unit="view.unit"
          :label="view.detail"
          :context="view.context"
          :delta="view.delta"
        />
        <WidgetSparkline
          v-if="chartAvailable && view.chart"
          :values="view.chart"
          :labels="view.chartLabels"
          :unit="view.chartUnit ?? view.unit"
          :label="view.title || view.detail || card.label"
          :area="card.type === 'strength'"
        />
        <p
          v-if="card.type === 'strength' && view.note"
          class="widget-metric-label"
        >
          {{ view.note }}
        </p>
      </div>
      <div
        v-else-if="card.type === 'consistency'"
        class="widget-body widget-consistency"
      >
        <WidgetMetric :value="view.value" :label="view.detail" />
        <WidgetCoverage
          v-if="view.coverage?.length"
          :rows="view.coverage"
          :dates="view.dates"
          single
        />
        <WidgetStatGrid v-if="rows.length" :rows="rows" />
      </div>
      <div
        v-else-if="card.type === 'coverage'"
        class="widget-body widget-coverage-body"
      >
        <WidgetCoverage
          v-if="view.coverage?.length"
          :rows="view.coverage"
          :dates="view.dates"
        />
        <p v-else class="widget-empty">No qualifying records.</p>
      </div>
      <div
        v-else-if="card.type === 'next-workout'"
        class="widget-body widget-workout"
      >
        <WidgetMetric :value="view.value" :context="view.detail" text-value />
        <ul v-if="rows.length" class="widget-exercises">
          <li v-for="(row, index) in rows" :key="index">
            <span v-if="row.amount" class="widget-exercise-sets">{{
              row.amount
            }}</span>
            <span class="widget-exercise-name" :title="row.label">{{
              row.label
            }}</span>
            <span v-if="row.value" class="widget-exercise-reps">{{
              row.value
            }}</span>
          </li>
        </ul>
        <p
          v-if="(view.totalRows ?? 0) > rows.length"
          class="widget-metric-label"
        >
          +{{ view.totalRows! - rows.length }} more
        </p>
      </div>
      <div
        v-else-if="card.type === 'adherence'"
        class="widget-body widget-adherence"
      >
        <svg
          v-if="view.progress != null"
          viewBox="0 0 44 44"
          class="widget-adherence-ring"
          role="img"
          :aria-label="view.value + ' ' + view.unit"
        >
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            class="widget-ring-track"
            stroke-width="4"
          />
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            class="widget-ring-fill"
            stroke-width="4"
            pathLength="100"
            :stroke-dasharray="view.progress * 100 + ' 100'"
            transform="rotate(-90 22 22)"
            stroke-linecap="round"
          />
        </svg>
        <div class="widget-adherence-result">
          <WidgetMetric
            :value="view.value"
            :unit="view.unit"
            :label="view.detail"
            secondary
          />
          <dl v-if="rows.length" class="widget-facts">
            <div v-for="row in rows" :key="row.label">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <div
        v-else-if="
          card.type === 'meals' ||
          card.type === 'journal-history' ||
          card.type === 'milestones'
        "
        class="widget-body widget-list-body"
      >
        <WidgetRecordList
          v-if="rows.length"
          :rows="rows"
          :kind="
            card.type === 'meals'
              ? 'meal'
              : card.type === 'milestones'
                ? 'milestone'
                : 'journal'
          "
        />
        <p v-else class="widget-empty">{{ view.note || "No records yet." }}</p>
      </div>
      <div
        v-else-if="card.type === 'current-place'"
        class="widget-body widget-status widget-place"
      >
        <WidgetMetric
          :value="view.value"
          :label="view.detail"
          :context="view.context"
          text-value
        />
        <WidgetPlaceDay
          v-if="view.daySegments?.length"
          :segments="view.daySegments"
        />
        <WidgetTimeline
          v-if="view.timeline?.length"
          :events="view.timeline"
          :expanded="card.width === 'full'"
        />
      </div>
      <div
        v-else-if="card.type === 'current-session' || card.type === 'mobility'"
        class="widget-body widget-status"
      >
        <WidgetMetric
          :value="view.value"
          :unit="view.unit"
          :label="view.detail"
          :context="view.context"
          :text-value="card.type !== 'mobility'"
        />
        <WidgetStatGrid v-if="rows.length" :rows="rows" />
      </div>
      <div
        v-else-if="card.type === 'insight'"
        class="widget-body widget-insight"
      >
        <p class="widget-insight-title">{{ view.value }}</p>
        <p class="widget-metric-label">{{ view.context }}</p>
      </div>
      <p v-else class="widget-empty">No records yet.</p>
    </template>
    <template
      v-if="
        !needsSetup &&
        (populated || !(error || view.failure)) &&
        (footnote || view.action)
      "
      #footer
    >
      <p
        v-if="
          footnote &&
          !error &&
          !view.failure &&
          (populated ||
            !['meals', 'journal-history', 'milestones', 'top-apps'].includes(
              card.type,
            ))
        "
        class="widget-footnote"
      >
        {{ footnote }}
      </p>
      <WidgetAction v-if="view.action" :href="link" icon="right">{{
        view.action
      }}</WidgetAction>
    </template>
  </WidgetCard>
</template>
