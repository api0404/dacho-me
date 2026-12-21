<script setup lang="ts">
import type { WidgetSegment } from "./widgetModels";
defineProps<{ segments: WidgetSegment[] }>();
</script>
<template>
  <div v-if="segments.length" class="widget-distribution">
    <div class="widget-segment-track" aria-hidden="true">
      <span
        v-for="(item, index) in segments"
        :key="index"
        :style="{
          flexBasis: item.fraction * 100 + '%',
          background: item.accent,
        }"
      />
    </div>
    <dl class="widget-distribution-legend">
      <div v-for="(item, index) in segments" :key="index">
        <dt><i :style="{ background: item.accent }" />{{ item.label }}</dt>
        <dd>{{ item.value }}</dd>
      </div>
    </dl>
  </div>
</template>
