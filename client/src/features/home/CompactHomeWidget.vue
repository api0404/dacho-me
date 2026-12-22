<script setup lang="ts">
import WidgetCard from "./WidgetCard.vue";
import WidgetStatGrid from "./WidgetStatGrid.vue";
import WidgetProgress from "./WidgetProgress.vue";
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
const props = defineProps<{
  card: HomeCard;
  view: WidgetView;
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ configure: []; retry: [] }>();
const definition = computed(() => widgetDefinition(props.card.type)!);
const trend = computed(() =>
  ["weight-velocity", "strength", "measurements", "saved-metric"].includes(
    props.card.type,
  ),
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
  ["top-apps", "meals", "journal-history", "coverage", "milestones"].includes(
    props.card.type,
  )
    ? props.view.context
    : undefined,
);
const link = computed(() => props.view.href || definition.value.href);
</script>
<template>
  <WidgetCard
    :title="card.label"
    :icon="definition.icon"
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
        <WidgetStatGrid
          v-if="card.type === 'screen-time' && rows.length"
          :rows="rows"
        />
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
          :label="view.detail || card.label"
        />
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
        <WidgetMetric
          :value="view.value"
          :label="view.detail"
          :context="view.context"
          text-value
        />
        <WidgetRecordList v-if="rows.length" :rows="rows" kind="workout" />
        <p
          v-if="(view.totalRows ?? 0) > 2"
          class="widget-workout-more widget-workout-more-mobile"
        >
          +{{ (view.totalRows ?? 0) - 2 }} more
          {{ view.totalRows === 3 ? "exercise" : "exercises" }}
        </p>
        <p
          v-if="(view.totalRows ?? 0) > 3"
          class="widget-workout-more widget-workout-more-narrow"
        >
          +{{ (view.totalRows ?? 0) - 3 }} more exercises
        </p>
        <p
          v-if="(view.totalRows ?? 0) > 6"
          class="widget-workout-more widget-workout-more-wide"
        >
          +{{ (view.totalRows ?? 0) - 6 }} more exercises
        </p>
      </div>
      <div
        v-else-if="card.type === 'adherence'"
        class="widget-body widget-adherence"
      >
        <div class="widget-adherence-hero">
          <WidgetMetric
            :value="view.value"
            :label="view.detail"
            :context="view.context"
          />
          <svg
            v-if="view.progress != null"
            viewBox="0 0 44 44"
            class="widget-adherence-ring"
            role="img"
            :aria-label="'Matched ' + view.value"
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
        </div>
        <WidgetStatGrid v-if="rows.length" :rows="rows" />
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
        <p class="widget-insight-title">{{ view.detail }}</p>
        <WidgetMetric :value="view.value" :label="view.context" />
        <div v-if="view.progress != null" class="widget-insight-coverage">
          <WidgetProgress :value="view.progress" label="Paired data coverage" />
        </div>
        <WidgetStatGrid v-if="rows.length" :rows="rows" />
      </div>
      <p v-else class="widget-empty">No records yet.</p>
    </template>
    <template
      v-if="
        !needsSetup &&
        (populated || !(error || view.failure)) &&
        (view.note || view.action)
      "
      #footer
    >
      <p
        v-if="
          view.note &&
          !error &&
          !view.failure &&
          (populated ||
            !['meals', 'journal-history', 'milestones', 'top-apps'].includes(
              card.type,
            ))
        "
        class="widget-footnote"
      >
        {{ view.note }}
      </p>
      <WidgetAction v-if="view.action" :href="link" icon="right">{{
        view.action
      }}</WidgetAction>
    </template>
  </WidgetCard>
</template>
