<script setup lang="ts">
import { computed } from "vue";
import type { HomeCard } from "./layout";
import type { Day, Goals } from "../nutrition/types";
import { dailyIntake } from "../nutrition/daily-intake";
import DailyIntake from "../nutrition/DailyIntake.vue";
import { nutritionWidgetView } from "./widgetModels";
import { widgetDefinition } from "./widgetRegistry";
import WidgetCard from "./WidgetCard.vue";
import WidgetMetric from "./WidgetMetric.vue";
import WidgetMetricPair from "./WidgetMetricPair.vue";
import WidgetStatGrid from "./WidgetStatGrid.vue";
import WidgetProgress from "./WidgetProgress.vue";
import WidgetHeaderAction from "./WidgetHeaderAction.vue";
import WidgetState from "./WidgetState.vue";
const props = defineProps<{
  card: HomeCard;
  day: string;
  today: string;
  summary?: Day;
  targets?: Goals;
  loading?: boolean;
  error?: string;
}>();
defineEmits<{ retry: [] }>();
const view = computed(() =>
  nutritionWidgetView(
    props.card.type === "remaining" ? "remaining" : "nutrition",
    {
      day: props.day,
      today: props.today,
      nutrition: props.summary,
      targets: props.targets,
    },
  ),
);
const intake = computed(() =>
  props.card.type === "nutrition" && props.summary
    ? dailyIntake(props.summary.totals, props.targets)
    : undefined,
);
const definition = computed(() => widgetDefinition(props.card.type)!);
</script>
<template>
  <WidgetCard
    :title="card.label"
    :icon="definition.icon"
    :href="'/nutrition?date=' + day"
    class="home-nutrition-card"
    :class="
      card.type === 'nutrition' ? 'home-nutrition' : 'home-widget-remaining'
    "
    :aria-busy="loading || undefined"
    :refresh-error="
      view.rows && error ? error + ' Showing loaded data.' : undefined
    "
    :refresh-busy="loading"
    @retry="$emit('retry')"
  >
    <template #controls>
      <WidgetHeaderAction :href="view.href!" icon="add" label="Add food"
        >Add</WidgetHeaderAction
      >
    </template>
    <WidgetState
      v-if="loading && !view.rows"
      title="Loading intake…"
      icon="loading"
    />
    <WidgetState
      v-else-if="error && !view.rows"
      title="Unable to refresh"
      :description="error"
      icon="warning"
      action="Retry"
      @action="$emit('retry')"
    />
    <WidgetState
      v-else-if="!view.rows"
      title="No intake summary"
      description="Record food to see the daily intake."
      icon="nutrition"
    />
    <DailyIntake v-else-if="intake" :view="intake" class="widget-intake" />
    <div v-else class="widget-body widget-intake">
      <WidgetMetricPair>
        <WidgetMetric
          :value="view.value"
          :unit="view.unit"
          :label="view.detail"
          :context="view.context"
        />
        <template v-if="view.companion" #secondary
          ><WidgetMetric
            :value="view.companion.value"
            :label="view.companion.label"
            :unit="view.companion.unit"
            secondary
        /></template>
      </WidgetMetricPair>
      <WidgetProgress
        v-if="view.progress != null"
        :value="view.progress"
        label="Energy target progress"
      />
      <WidgetStatGrid :rows="view.rows" variant="macros" />
    </div>
    <template v-if="view.note" #footer>
      <p class="widget-footnote">{{ view.note }}</p>
    </template>
  </WidgetCard>
</template>
