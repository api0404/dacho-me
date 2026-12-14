<script setup lang="ts">
import type {WidgetRow} from "./widgetModels";
defineProps<{rows:WidgetRow[]}>();
</script>
<template>
  <ol class="widget-rank-list">
    <li v-for="(row,index) in rows" :key="index">
      <span class="widget-rank-index">{{index+1}}</span>
      <div class="widget-rank-body">
        <div class="widget-rank-label"><strong>{{row.label}}</strong><span>{{row.value}}</span></div>
        <div class="widget-rank-track" :aria-label="row.label+' · '+Math.round((row.fraction??0)*100)+'% of ranked time'">
          <span :style="{width:(row.fraction??0)*100+'%',background:row.accent||'var(--home-trend-ink)'}"/>
        </div>
      </div>
    </li>
  </ol>
</template>
