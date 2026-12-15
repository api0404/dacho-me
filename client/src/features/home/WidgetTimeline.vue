<script setup lang="ts">
defineProps<{events:{label:string;value:string;secondary?:string}[]}>();
</script>
<template>
  <ol class="widget-timeline" aria-label="Recorded visit timeline">
    <li v-for="(event,index) in events" :key="index">
      <span class="widget-timeline-marker" aria-hidden="true"/>
      <div class="widget-timeline-copy">
        <strong>{{event.value}}</strong>
        <span>{{event.label}}</span>
        <small v-if="event.secondary">{{event.secondary}}</small>
      </div>
    </li>
  </ol>
</template>
