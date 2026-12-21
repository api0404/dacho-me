<script setup lang="ts">
import { duration, percent } from "./report-format";
import type { Device, Report, Span } from "./types";

const props = defineProps<{
  report: Pick<Report, "timezone" | "start" | "end" | "calendarEnd" | "lanesTruncated">;
  lanes: { device: Device; spans: Span[] }[];
  clock: (value: number) => string;
  spanLabel: (value: Span) => string;
  selectedDeviceName?: string;
}>();
const selectedSpan = defineModel<Span>();

function position(span: Span) {
  const { start, calendarEnd } = props.report;
  const full = calendarEnd - start || 1;
  return {
    left: percent(span.start - start, full) + "%",
    width: percent(span.end - span.start, full) + "%",
  };
}
</script>

<template>
  <div class="digital-timeline">
    <div class="tracker-entry">
      <h2>Device timeline</h2>
      <small>{{ report.timezone }}</small>
    </div>
    <div class="digital-axis">
      <span>{{ clock(report.start) }}</span
      ><span>{{
        clock(
          report.start +
            (report.calendarEnd - report.start) / 2,
        )
      }}</span
      ><span>{{ clock(report.calendarEnd) }}</span>
    </div>
    <div
      v-for="lane in lanes"
      :key="lane.device.id"
      class="digital-lane"
    >
      <small>{{ lane.device.label }}</small>
      <div class="digital-track">
        <div
          class="digital-future"
          :style="{
            left:
              percent(
                report.end - report.start,
                report.calendarEnd - report.start,
              ) + '%',
          }"
          aria-hidden="true"
        ></div>
        <button
          v-for="(span, i) in lane.spans"
          :key="i"
          type="button"
          class="digital-segment"
          :data-state="span.inferred ? 'inferred' : span.state"
          :style="position(span)"
          :title="spanLabel(span)"
          :aria-label="spanLabel(span)"
          @click="selectedSpan = span"
        ></button>
      </div>
      <small v-if="!lane.spans.length">No observations</small>
    </div>
    <div class="digital-legend">
      <small><i class="active-dot" />Active</small
      ><small><i class="afk-dot" />AFK</small
      ><small><i class="inferred-dot" />Inferred active</small
      ><small><i class="ambiguous-dot" />Uncertain</small
      ><small><i class="unknown-dot" />Unobserved</small>
    </div>
    <small v-if="report.lanesTruncated"
      >Timeline display is capped; totals use the full bounded
      result.</small
    >
    <p v-if="selectedSpan" class="digital-detail">
      {{ selectedDeviceName }} ·
      {{ spanLabel(selectedSpan) }} ·
      {{ duration(selectedSpan.end - selectedSpan.start) }}
    </p>
  </div>
</template>

<style scoped>
.digital-timeline {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.digital-axis {
  display: flex;
  justify-content: space-between;
  font-size: 0.79rem;
  color: var(--muted);
}
.digital-lane {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.digital-track {
  position: relative;
  height: 19px;
  background: var(--line);
  border-radius: 30px;
  overflow: hidden;
}
.digital-segment {
  position: absolute;
  height: 100%;
  min-width: 1px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: #79a98f;
}
.digital-segment[data-state="afk"] {
  background: #88919f;
}
.digital-segment[data-state="inferred"], .inferred-dot {
  background: #9ab7ad;
}
.digital-segment[data-state="unknown"] {
  background: #b69156;
}
.digital-segment:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: -2px;
  z-index: 2;
}
.digital-future {
  position: absolute;
  inset-block: 0;
  right: 0;
  background: var(--bg);
  box-shadow: inset 0 0 0 1px var(--line);
  border-radius: 0 30px 30px 0;
  pointer-events: none;
}
.digital-legend {
  display: flex;
  gap: 6px 12px;
  flex-wrap: wrap;
}
.digital-legend i {
  display: inline-block;
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  vertical-align: 1px;
  margin-inline-end: 4px;
}
.active-dot {
  background: #79a98f;
}
.afk-dot {
  background: #88919f;
}
.ambiguous-dot {
  background: #b69156;
}
.unknown-dot {
  background: var(--line);
}
.digital-detail {
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  overflow-wrap: anywhere;
}
h2, p { margin: 0; }
h2 { font-size: 1rem; font-weight: 550; letter-spacing: -0.015em; }
small { color: var(--muted); font-size: 0.79rem; }
:is(small, p) { overflow-wrap: anywhere; }
</style>
