<script setup lang="ts">
import {computed} from "vue";
import ChartInspection from "../../shared/ChartInspection.vue";
type Point={x:number;y:number;label:string;values:string[];startsSegment?:boolean;selected?:boolean};
const props=defineProps<{points:Point[];label:string;selectedX?:number;compact?:boolean}>();
const path=computed(()=>props.points.map((p,i)=>(i===0||p.startsSegment?"M ":"L ")+(p.x*200)+" "+(p.y*48)).join(" "));
</script>
<template>
  <div class="widget-trend-chart" :class="{'widget-plot-compact':compact}">
    <ChartInspection :points="points" :label="label">
      <svg viewBox="0 0 200 48" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="200" y1="47" y2="47" class="widget-chart-guide"/>
        <line x1="0" x2="200" y1="24" y2="24" class="widget-chart-guide"/>
        <line v-if="selectedX!=null" :x1="selectedX*200" :x2="selectedX*200" y1="0" y2="48" class="widget-chart-selection"/>
        <path v-if="path" :d="path" fill="none" stroke="currentColor" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
        <circle v-for="(point,index) in points" :key="index" :cx="point.x*200" :cy="point.y*48" :r="point.selected||index===points.length-1?2:1.2" fill="currentColor"/>
      </svg>
    </ChartInspection>
  </div>
</template>
