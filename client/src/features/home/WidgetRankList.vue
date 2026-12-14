<script setup lang="ts">
import WidgetProgress from "./WidgetProgress.vue";
import type {WidgetRow} from "./widgetModels";
defineProps<{rows:WidgetRow[]}>();
</script>
<template>
  <ol class="widget-rank-list">
    <li v-for="(row,index) in rows" :key="index">
      <span class="widget-rank-index">{{index+1}}</span>
      <div class="widget-rank-body">
        <div class="widget-rank-label"><strong>{{row.label}}</strong><span>{{row.value}}</span></div>
        <WidgetProgress class="widget-rank-track" :value="row.fraction??0" :label="row.label+' · '+Math.round((row.fraction??0)*100)+'% of ranked time'" :accent="row.accent"/>
      </div>
    </li>
  </ol>
</template>
