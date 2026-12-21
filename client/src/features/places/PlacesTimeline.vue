<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  duration,
  locationSegmentLabel,
  segmentDuration,
  segmentEvidence,
  type Analysis,
  type Span,
  type Visit,
  type Zone,
} from "./model";
const props = defineProps<{
  analysis: Analysis;
  zones: Zone[];
  compact?: boolean;
  pending?: Visit;
  showLegend?: boolean;
  showDiagnostics?: boolean;
  filtered?: boolean;
}>();
const zone = (id?: string) => props.zones.find((zone) => zone.id === id);
const span = computed(() =>
  props.analysis.from === props.analysis.to
    ? props.analysis.calendarEnd - props.analysis.start
    : props.analysis.end - props.analysis.start,
);
const day = computed(() => props.analysis.from === props.analysis.to);
const selected = ref<Span>();
watch(
  () => props.analysis,
  () => {
    selected.value = undefined;
  },
);
function pendingBlock(block: Span) {
  return (
    !!props.pending &&
    block.type === "unknown" &&
    block.start === props.pending.end &&
    block.end === props.analysis.end
  );
}
function label(block: Span) {
  return pendingBlock(block)
    ? "Unconfirmed continuation"
    : (zone(block.zoneId)?.name ?? locationSegmentLabel(block, props.filtered));
}
function time(value: number) {
  if (value === props.analysis.calendarEnd && day.value) return "24:00";
  return new Intl.DateTimeFormat(undefined, {
    timeZone: props.analysis.timezone,
    timeStyle: "short",
  }).format(value);
}
function describe(block: Span) {
  return (
    label(block) +
    " · " +
    time(block.start) +
    "–" +
    time(block.end) +
    " · " +
    segmentDuration(block.end - block.start) +
    (block.reconstructed
      ? " · " + (segmentEvidence(block) || "Reconstructed GPS gap")
      : block.method
        ? " · " + block.method
        : "")
  );
}
const positions = computed(() => {
  const { start, calendarEnd, timezone } = props.analysis;
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return [0, 0.25, 0.5, 0.75, 1].map((fraction) =>
    fraction === 1
      ? "24:00"
      : format.format(start + (calendarEnd - start) * fraction),
  );
});
</script>

<template>
  <div v-if="span > 0" class="places-time">
    <div class="places-time-bar" role="group" aria-label="Day timeline">
      <button
        v-for="block in analysis.spans"
        :key="block.start"
        type="button"
        :aria-label="describe(block)"
        :aria-pressed="selected?.start === block.start"
        @click="selected = selected?.start === block.start ? undefined : block"
        :class="[
          'places-time-' + block.type,
          block.method,
          {
            'places-time-reconstructed': block.reconstructed,
            'places-time-pending':
              pending &&
              block.type === 'unknown' &&
              block.start === pending.end &&
              block.end === analysis.end,
          },
        ]"
        :title="describe(block)"
        :style="{
          width: ((block.end - block.start) * 100) / span + '%',
          '--places-zone': zone(
            block.zoneId ??
              (pending &&
              block.type === 'unknown' &&
              block.start === pending.end &&
              block.end === analysis.end
                ? pending.zoneId
                : undefined),
          )?.color,
        }"
      ></button>
      <span
        v-if="day && analysis.end < analysis.calendarEnd"
        class="places-time-future"
        :style="{
          width: ((analysis.calendarEnd - analysis.end) * 100) / span + '%',
        }"
        title="Future time"
      ></span>
    </div>
    <div v-if="day && !compact" class="places-entry muted" aria-hidden="true">
      <small v-for="position in positions" :key="position">{{
        position
      }}</small>
    </div>
    <div v-if="selected" class="places-time-selection" role="status">
      <strong>{{ label(selected) }}</strong><small>{{
        describe(selected).slice(label(selected).length + 3)
      }}</small>
    </div>
    <small
      v-if="showDiagnostics !== false && analysis.reconstructedDuration"
      class="muted"
      >Striped gaps:
      {{ duration(analysis.reconstructedDuration) }} reconstructed (excluded
      from coverage)</small
    >
    <small v-if="showDiagnostics !== false && pending" class="places-ongoing"
      >Striped segment: unconfirmed continuation ({{
        duration(analysis.end - pending.end)
      }})</small
    >
    <div
      v-if="!compact && showLegend !== false"
      class="places-coverage"
      aria-label="Tracking coverage"
    >
      <small
        ><i class="places-time-known" />
        {{ duration(analysis.totals.known) }} in zones</small
      >
      <small
        ><i class="places-time-movement" />
        {{ duration(analysis.totals.movement) }} estimated movement</small
      >
      <small v-if="analysis.totals.unclassified"
        ><i class="places-time-unclassified" />
        {{ duration(analysis.totals.unclassified) }} unclassified</small
      >
      <small v-if="analysis.totals.uncertain"
        ><i class="places-time-uncertain" />
        {{ duration(analysis.totals.uncertain) }} insufficient evidence</small
      >
      <small
        ><i class="places-time-unknown" />
        {{ duration(analysis.totals.unknown) }}
        {{ filtered ? "unknown / filtered" : "no data" }}</small
      >
    </div>
  </div>
</template>
