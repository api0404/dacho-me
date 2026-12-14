<script setup lang="ts">
import {computed} from "vue";
import type {HomeCard} from "./layout";
import type {Day,Goals} from "../nutrition/types";
import {nutritionWidgetView} from "./widgetModels";
import {widgetDefinition} from "./widgetRegistry";
import WidgetCard from "./WidgetCard.vue";
import WidgetMetric from "./WidgetMetric.vue";
import WidgetMetricPair from "./WidgetMetricPair.vue";
import WidgetStatGrid from "./WidgetStatGrid.vue";
import WidgetProgress from "./WidgetProgress.vue";
import WidgetAction from "./WidgetAction.vue";
import WidgetState from "./WidgetState.vue";
const props=defineProps<{card:HomeCard;day:string;summary?:Day;targets?:Goals;loading?:boolean;error?:string}>();
defineEmits<{retry:[]}>();
const view=computed(()=>nutritionWidgetView(props.card.type==="remaining"?"remaining":"nutrition",{day:props.day,nutrition:props.summary,targets:props.targets}));
const definition=computed(()=>widgetDefinition(props.card.type)!);
</script>
<template>
  <WidgetCard :title="card.label" :icon="definition.icon" :href="'/nutrition?date='+day" class="home-nutrition-card" :class="card.type==='nutrition'?'home-nutrition':'home-widget-remaining'" :aria-busy="loading||undefined">
    <WidgetState v-if="loading&&!view.rows" title="Loading intake…" icon="loading"/>
    <WidgetState v-else-if="error&&!view.rows" title="Unable to refresh" description="No current intake summary." icon="warning" action="Retry" @action="$emit('retry')"/>
    <WidgetState v-else-if="!view.rows" title="No intake summary" description="Record food to see the daily intake." icon="nutrition"/>
    <div v-else class="widget-body widget-intake">
      <WidgetMetricPair>
        <WidgetMetric :value="view.value" :unit="view.unit" :label="view.detail" :context="view.context"/>
        <template v-if="view.companion" #secondary><WidgetMetric :value="view.companion.value" :label="view.companion.label" :unit="view.companion.unit" compact/></template>
      </WidgetMetricPair>
      <WidgetProgress v-if="view.progress!=null" :value="view.progress" label="Energy target progress"/>
      <WidgetStatGrid :rows="view.rows" variant="macros"/>
    </div>
    <template #footer>
      <WidgetAction :href="view.href" icon="add">Add food</WidgetAction>
      <p v-if="error||view.note" class="widget-footnote" role="status">{{error?"Could not refresh · showing loaded data.":view.note}}</p>
    </template>
  </WidgetCard>
</template>
