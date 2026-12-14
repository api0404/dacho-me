<script setup lang="ts">
import { computed } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { lineSegments } from "../analytics/model";
import type { HomeCard } from "./layout";
import { widgetDefinition } from "./widgetRegistry";
import type { WidgetView } from "./widgetModels";
const props = defineProps<{ card: HomeCard; view: WidgetView; loading?: boolean; error?: string }>();
const definition = computed(()=>widgetDefinition(props.card.type)!);
const chart = computed(()=>lineSegments(props.view.chart??[],200,42));
const chartDots = computed(()=> (props.view.chart??[]).flatMap((value,index,all)=>value==null?[]:[{x:all.length===1?100:index*200/(all.length-1),y:42-(value-chart.value.lo)/(chart.value.hi-chart.value.lo)*42}]));
</script>
<template>
  <article class="home-card home-compact-widget" :data-width="card.width" :aria-busy="loading || undefined">
    <a class="home-card-heading" :href="view.href || definition.href">
      <h3><AppIcon :name="definition.icon" />{{ card.label }}</h3>
      <AppIcon name="right" :size="18"/>
    </a>
    <p v-if="loading && !view.value && !view.rows?.length" class="home-note" role="status">Loading…</p>
    <div v-else class="home-compact-content" :class="{ 'has-details': !!(view.rows?.length || chartDots.length) && !!view.value }">
      <div v-if="view.value || view.detail" class="home-compact-primary">
        <p v-if="view.value" class="home-number" :class="{ 'home-compact-text-value': !/^[-+−\\d]/.test(view.value) && view.value !== '—' }">{{ view.value }} <small v-if="view.unit">{{ view.unit }}</small></p>
        <p v-if="view.detail" class="home-note">{{ view.detail }}</p>
      </div>
      <div v-if="view.rows?.length || chartDots.length" class="home-compact-details">
        <svg v-if="chartDots.length" class="home-compact-chart" viewBox="0 0 200 44" preserveAspectRatio="none" role="img" :aria-label="'Trend for '+card.label">
          <polyline v-for="(segment,index) in chart.segments" :key="index" :points="segment" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
          <circle v-for="(point,index) in chartDots" :key="'p'+index" :cx="point.x" :cy="point.y" r="1.7" fill="currentColor"/>
        </svg>
        <dl v-if="view.rows?.length" class="home-compact-rows">
          <div v-for="(row,index) in view.rows" :key="index" class="home-compact-row">
            <dt>{{ row.label }}</dt><dd>{{ row.value }}</dd>
            <progress v-if="row.fraction != null" :value="row.fraction" max="1" :aria-label="row.label"/>
          </div>
        </dl>
      </div>
    </div>
    <div v-if="view.coverage?.length" class="home-coverage-grid" :aria-label="'Seven-day record coverage'">
      <div v-for="row in view.coverage" :key="row.label" class="home-coverage-row">
        <span>{{ row.label }}</span>
        <div class="home-coverage-days" :aria-label="row.label + ': ' + row.days.filter(Boolean).length + ' of 7 days'">
          <span v-for="(recorded,index) in row.days" :key="index" :class="{recorded}" :title="recorded ? 'Record present' : 'No qualifying record'"></span>
        </div>
      </div>
    </div>
    <p v-if="error" class="home-note" role="status">Could not refresh data.</p>
    <p v-else-if="view.note" class="home-note home-compact-note">{{ view.note }}</p>
    <a v-if="view.action" class="home-widget-action" :href="view.href || definition.href"><AppIcon name="right" :size="16"/>{{ view.action }}</a>
  </article>
</template>
