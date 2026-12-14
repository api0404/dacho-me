<script setup lang="ts">
import {computed} from "vue";
import {lineSegments} from "../analytics/model";
import ChartInspection from "../../shared/ChartInspection.vue";
const props=defineProps<{values:(number|null)[];label:string;labels?:string[];unit?:string}>();
const chart=computed(()=>lineSegments(props.values,200,48));
const dots=computed(()=>props.values.flatMap((v,i,all)=>v==null?[]:[{x:all.length===1?100:i*200/(all.length-1),y:48-(v-chart.value.lo)/(chart.value.hi-chart.value.lo)*48,value:v,index:i}]));
const points=computed(()=>dots.value.map(p=>({x:p.x/200,y:p.y/48,label:props.labels?.[p.index]||props.label,values:[new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(p.value)+(props.unit?" "+props.unit:"")]})));
</script>
<template>
  <div v-if="dots.length" class="widget-trend-chart">
    <ChartInspection :points="points" :label="label">
      <svg viewBox="0 0 200 48" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="200" y1="47" y2="47" class="widget-chart-guide"/>
        <line x1="0" x2="200" y1="24" y2="24" class="widget-chart-guide"/>
        <polyline v-for="(segment,index) in chart.segments" :key="index" :points="segment" fill="none" stroke="currentColor" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
        <circle v-for="(point,index) in dots" :key="index" :cx="point.x" :cy="point.y" :r="index===dots.length-1?2:1.2" fill="currentColor"/>
      </svg>
    </ChartInspection>
  </div>
</template>
