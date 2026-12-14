<script setup lang="ts">
import { computed } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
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
const props = defineProps<{ card: HomeCard; view: WidgetView; loading?: boolean; error?: string }>();
const emit=defineEmits<{configure:[];retry:[]}>();
const definition = computed(()=>widgetDefinition(props.card.type)!);
const trend = computed(()=>["weight-velocity","strength","measurements","saved-metric"].includes(props.card.type));
const distribution = computed(()=>["activity-breakdown","place-time","screen-time"].includes(props.card.type));
const chartAvailable=computed(()=>(props.view.chart??[]).filter(v=>v!=null&&Number.isFinite(v)).length>=2);
const populated = computed(()=>!!(props.view.value&&props.view.value!=="—"||props.view.rows?.length||props.view.segments?.length||props.view.coverage?.length||chartAvailable.value));
const needsSetup=computed(()=>!!definition.value.selection&&!props.card.selection);
const rows = computed(()=>props.view.rows??[]);
const headerContext = computed(()=>["top-apps","meals","journal-history","coverage","milestones"].includes(props.card.type)?props.view.context:undefined);
const link= computed(()=>props.view.href||definition.value.href);
</script>
<template>
  <article class="home-card home-designed-widget" :class="'home-widget-'+card.type" :data-width="card.width" :aria-busy="loading || undefined">
    <a class="home-card-heading widget-heading" :href="link">
      <h3><AppIcon :name="definition.icon" />{{ card.label }}</h3>
      <span class="widget-heading-context" v-if="headerContext">{{headerContext}}</span>
      <AppIcon name="right" :size="18"/>
    </a>
    <p v-if="headerContext" class="widget-narrow-context">{{headerContext}}</p>
    <WidgetState v-if="needsSetup" :title="'Choose ' + definition.selection?.toLowerCase()" description="Select what this widget should display." icon="settings" action="Configure widget" @action="emit('configure')"/>
    <WidgetState v-else-if="loading && !populated" title="Loading…" icon="loading"/>
    <WidgetState v-else-if="(error || view.failure) && !populated" title="Unable to refresh"  :description="view.failure || 'No current data is available.'" icon="warning" action="Retry" @action="emit('retry')"/>
    <WidgetState v-else-if="card.type==='insight'&&!populated" title="No ranked insights yet" description="More paired observations are needed for a reliable association." icon="analysis"/>
    <WidgetState v-else-if="trend&&!populated" title="No recorded values" :description="view.detail" icon="history"/>
    <template v-else>
      <!-- Nutrition: energy and macro gap are complementary, not two copies of the daily intake. -->
      <div v-if="card.type==='remaining'" class="widget-body widget-remaining">
        <WidgetMetric :value="view.value" :unit="view.unit" :label="view.detail" :context="view.context"/>
        <progress v-if="view.progress!=null" class="widget-progress widget-energy-progress" :value="view.progress" max="1" aria-label="Energy target progress"/>
        <dl v-if="rows.length" class="widget-macro-grid">
          <div v-for="row in rows" :key="row.label">
            <dt>{{row.label}}</dt><dd>{{row.amount??row.value}}<small v-if="row.unit">{{row.unit}}</small></dd>
            <small class="widget-macro-state">{{row.secondary}}</small>
          </div>
        </dl>
      </div>
      <!-- Time distributions: a single proportional strip and a readable legend. -->
      <div v-else-if="distribution" class="widget-body widget-distribution-body" :class="{'widget-screen':card.type==='screen-time'}">
        <WidgetMetric :value="view.value" :label="view.detail" :context="view.context"/>
        <WidgetDistribution v-if="view.segments?.length" :segments="view.segments"/>
        <dl v-if="card.type==='screen-time'&&rows.length" class="widget-stat-grid">
          <div v-for="row in rows" :key="row.label"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></div>
        </dl>
      </div>
      <!-- Application ranking has no unrelated oversized total on the left. -->
      <div v-else-if="card.type==='top-apps'" class="widget-body widget-ranking">
        <WidgetRankList v-if="rows.length" :rows="rows"/>
        <p v-else class="widget-empty">No recorded applications.</p>
      </div>
      <!-- Series widgets share the chart primitives but keep their own measurement and period. -->
      <div v-else-if="trend" class="widget-body widget-trend">
        <WidgetMetric :value="view.value" :unit="view.unit" :label="view.detail" :context="view.context" :delta="view.delta"/>
        <WidgetSparkline v-if="chartAvailable && view.chart" :values="view.chart" :labels="view.chartLabels" :unit="view.chartUnit??view.unit" :label="view.detail||card.label"/>
      </div>
      <div v-else-if="card.type==='consistency'" class="widget-body widget-consistency">
        <WidgetMetric :value="view.value" :label="view.detail"/>
        <WidgetCoverage v-if="view.coverage?.length" :rows="view.coverage" :dates="view.dates" single/>
        <dl v-if="rows.length" class="widget-stat-grid">
          <div v-for="row in rows" :key="row.label"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></div>
        </dl>
      </div>
      <div v-else-if="card.type==='coverage'" class="widget-body widget-coverage-body">
        <WidgetCoverage v-if="view.coverage?.length" :rows="view.coverage" :dates="view.dates"/>
        <p v-else class="widget-empty">No qualifying records.</p>
      </div>
      <div v-else-if="card.type==='next-workout'" class="widget-body widget-workout">
        <WidgetMetric :value="view.value" :label="view.detail" :context="view.context" text-value/>
        <WidgetRecordList v-if="rows.length" :rows="rows" kind="workout"/>
        <p v-if="(view.totalRows??0)>3" class="widget-workout-more">
          <span class="widget-workout-more-narrow">+{{(view.totalRows??0)-3}} more exercises</span>
          <span v-if="(view.totalRows??0)>6" class="widget-workout-more-wide">+{{(view.totalRows??0)-6}} more exercises</span>
        </p>
      </div>
      <div v-else-if="card.type==='adherence'" class="widget-body widget-adherence">
        <div class="widget-adherence-hero">
          <WidgetMetric :value="view.value" :label="view.detail" :context="view.context"/>
          <svg v-if="view.progress!=null" viewBox="0 0 44 44" class="widget-adherence-ring" role="img" :aria-label="'Matched '+view.value">
            <circle cx="22" cy="22" r="18" fill="none" class="widget-ring-track" stroke-width="4"/>
            <circle cx="22" cy="22" r="18" fill="none" class="widget-ring-fill" stroke-width="4" pathLength="100" :stroke-dasharray="view.progress*100+' 100'" transform="rotate(-90 22 22)" stroke-linecap="round"/>
          </svg>
        </div>
        <dl v-if="rows.length" class="widget-stat-grid widget-adherence-stats">
          <div v-for="row in rows" :key="row.label"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></div>
        </dl>
      </div>
      <div v-else-if="card.type==='meals'||card.type==='journal-history'||card.type==='milestones'" class="widget-body widget-list-body">
        <WidgetRecordList v-if="rows.length" :rows="rows" :kind="card.type==='meals'?'meal':card.type==='milestones'?'milestone':'journal'"/>
        <p v-else class="widget-empty">{{view.note||'No records yet.'}}</p>
      </div>
      <div v-else-if="card.type==='current-place'||card.type==='current-session'||card.type==='mobility'" class="widget-body widget-status">
        <WidgetMetric :value="view.value" :unit="view.unit" :label="view.detail" :context="view.context" :text-value="card.type!=='mobility'"/>
        <dl v-if="rows.length" class="widget-stat-grid">
          <div v-for="row in rows" :key="row.label"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></div>
        </dl>
      </div>
      <div v-else-if="card.type==='insight'" class="widget-body widget-insight">
        <p class="widget-insight-title">{{view.detail}}</p>
        <WidgetMetric :value="view.value" :label="view.context"/>
        <div v-if="view.progress!=null" class="widget-insight-coverage">
          <progress class="widget-progress" :value="view.progress" max="1" aria-label="Paired data coverage"/>
        </div>
        <dl v-if="rows.length" class="widget-stat-grid">
          <div v-for="row in rows" :key="row.label"><dt>{{row.label}}</dt><dd>{{row.value}}</dd></div>
        </dl>
      </div>
      <p v-else class="widget-empty">No records yet.</p>
    </template>
    <footer v-if="!needsSetup && (populated || !(error||view.failure)) && (error||view.failure||view.note||view.action)" class="widget-footer">
      <p v-if="error||view.failure" class="widget-footnote" role="status">{{view.failure||"Could not refresh data."}}</p>
      <p v-else-if="view.note && (populated || !['meals','journal-history','milestones','top-apps'].includes(card.type))" class="widget-footnote">{{view.note}}</p>
      <a v-if="view.action" class="home-widget-action" :href="link"><AppIcon :name="card.type==='remaining'?'add':'right'" :size="16"/>{{view.action}}</a>
    </footer>
  </article>
</template>
