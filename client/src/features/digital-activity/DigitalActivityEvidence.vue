<script setup lang="ts">
import {
  duration,
  inferredTime,
  percent,
  unresolvedTime,
} from "./report-format";
import type { Day } from "./types";
defineProps<{
  report: Pick<Day, "deviceTime" | "unknown" | "inferredDeviceTime"> & {
    hasObservations: boolean;
  };
}>();
</script>

<template>
  <div v-if="report.hasObservations" class="digital-evidence">
    <div
      class="tracker-distribution-track digital-evidence-track"
      aria-hidden="true"
    >
      <span
        class="digital-confirmed-fill"
        :style="{
          width:
            percent(report.deviceTime, report.deviceTime + report.unknown) +
            '%',
        }"
      />
      <span
        class="digital-inferred-fill"
        :style="{
          width:
            percent(inferredTime(report), report.deviceTime + report.unknown) +
            '%',
        }"
      />
      <span
        class="digital-unresolved-fill"
        :style="{
          width:
            percent(
              unresolvedTime(report),
              report.deviceTime + report.unknown,
            ) + '%',
        }"
      />
    </div>
    <dl
      class="digital-evidence-values"
      aria-label="Activity evidence (device sum)"
    >
      <div>
        <dt><i class="active-dot" />Confirmed</dt>
        <dd>{{ duration(report.deviceTime) }}</dd>
      </div>
      <div>
        <dt><i class="inferred-dot" />Inferred</dt>
        <dd>{{ duration(inferredTime(report)) }}</dd>
      </div>
      <div>
        <dt><i class="ambiguous-dot" />Unresolved</dt>
        <dd>{{ duration(unresolvedTime(report)) }}</dd>
      </div>
    </dl>
    <small
      >Evidence breakdown sums devices; active time counts overlapping devices
      only once.</small
    >
  </div>
</template>

<style scoped>
.digital-evidence {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.digital-evidence-track {
  height: 7px;
}
.digital-evidence-values {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}
.digital-evidence-values dt {
  color: var(--muted);
  font-size: 0.75rem;
}
.digital-evidence-values dd {
  margin: 0;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.digital-evidence-values i {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-inline-end: 4px;
}
@media (max-width: 360px) {
  .digital-evidence-values {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
small {
  color: var(--muted);
  font-size: 0.79rem;
  overflow-wrap: anywhere;
}
.active-dot {
  background: #79a98f;
}
.inferred-dot {
  background: #9ab7ad;
}
.ambiguous-dot {
  background: #b69156;
}
</style>
