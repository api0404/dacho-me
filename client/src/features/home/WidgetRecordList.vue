<script setup lang="ts">
import WidgetProgress from "./WidgetProgress.vue";
import type {WidgetRow} from "./widgetModels";
defineProps<{rows:WidgetRow[];kind?:'workout'|'meal'|'journal'|'milestone'}>();
</script>
<template>
  <ul class="widget-record-list" :class="'widget-record-'+(kind||'plain')">
    <li v-for="(row,index) in rows" :key="index">
      <component :is="row.href?'a':'div'" :href="row.href" class="widget-record-line">
        <span v-if="kind==='workout'" class="widget-record-index">{{index+1}}</span>
        <div class="widget-record-copy">
          <strong>{{row.label}}</strong>
          <small v-if="row.secondary">{{row.secondary}}</small>
        </div>
        <span class="widget-record-value">{{row.value}}</span>
      </component>
      <WidgetProgress v-if="row.fraction!=null" :value="row.fraction" :label="row.label" :accent="row.accent"/>
    </li>
  </ul>
</template>
