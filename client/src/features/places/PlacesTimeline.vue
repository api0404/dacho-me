<script setup lang="ts">
import { computed } from "vue";
import { duration, type Analysis, type Visit, type Zone } from "./model";
const props = defineProps<{ analysis: Analysis; zones: Zone[]; compact?: boolean; pending?: Visit; showLegend?: boolean }>();
const zone = (id?: string) => props.zones.find(zone => zone.id === id);
const span = computed(() => props.analysis.from === props.analysis.to ? props.analysis.calendarEnd - props.analysis.start : props.analysis.end - props.analysis.start);
const day = computed(() => props.analysis.from === props.analysis.to);
const positions = computed(() => {
  const { start, calendarEnd, timezone } = props.analysis;
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return [0, .25, .5, .75, 1].map(fraction => fraction === 1 ? "24:00" : format.format(start + (calendarEnd - start) * fraction));
});
</script>

<template>
  <div v-if="span > 0" class="places-time">
    <div class="places-time-bar" aria-hidden="true">
      <span v-for="block in analysis.spans" :key="block.start" :class="['places-time-' + block.type, block.method, { 'places-time-pending': pending && block.type === 'unknown' && block.start === pending.end && block.end === analysis.end }]"
        :title="(pending && block.type === 'unknown' && block.start === pending.end && block.end === analysis.end ? 'Unconfirmed continuation' : zone(block.zoneId)?.name ?? (block.type === 'movement' ? 'Estimated movement' : 'Unknown')) + ' · ' + duration(block.end - block.start)"
        :style="{ width: (block.end - block.start) * 100 / span + '%', '--places-zone': zone(block.zoneId ?? (pending && block.type === 'unknown' && block.start === pending.end && block.end === analysis.end ? pending.zoneId : undefined))?.color }"></span>
      <span v-if="day && analysis.end < analysis.calendarEnd" class="places-time-future" :style="{ width: (analysis.calendarEnd - analysis.end) * 100 / span + '%' }" title="Future time"></span>
    </div>
    <div v-if="day && !compact" class="places-entry muted" aria-hidden="true"><small v-for="position in positions" :key="position">{{ position }}</small></div>
    <small v-if="pending" class="places-ongoing">Striped segment: unconfirmed continuation ({{ duration(analysis.end - pending.end) }})</small>
    <div v-if="!compact && showLegend !== false" class="places-coverage" aria-label="Tracking coverage">
      <small><i class="places-time-known" /> {{ duration(analysis.totals.known) }} in zones</small>
      <small><i class="places-time-movement" /> {{ duration(analysis.totals.movement) }} estimated movement</small>
      <small><i class="places-time-unknown" /> {{ duration(analysis.totals.unknown) }} unknown</small>
    </div>
  </div>
</template>
