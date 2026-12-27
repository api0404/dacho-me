<script setup lang="ts">
import { compactDuration, duration } from "./report-format";
import { summedTime, uniqueTime, type Basis } from "./activity-model";
import type { Report } from "./types";

defineProps<{ report: Report }>();
const basis = defineModel<Basis>("basis", { required: true });
</script>

<template>
  <div class="digital-basis-row">
    <div class="tracker-segment" role="group" aria-label="Activity basis">
      <button
        type="button"
        :aria-pressed="basis === 'estimated'"
        @click="basis = 'estimated'"
      >
        Estimated
      </button>
      <button
        type="button"
        :aria-pressed="basis === 'confirmed'"
        @click="basis = 'confirmed'"
      >
        Confirmed
      </button>
    </div>
  </div>
  <dl class="tracker-history-stats tracker-today-stats digital-stats">
    <div>
      <dt>
        {{
          basis === "estimated"
            ? "Estimated active time"
            : "Confirmed active time"
        }}
      </dt>
      <dd :title="duration(uniqueTime(report, basis))">
        {{
          report.hasObservations
            ? compactDuration(uniqueTime(report, basis))
            : "—"
        }}
      </dd>
    </div>
    <div>
      <dt>
        {{
          basis === "estimated"
            ? "Estimated device time"
            : "Confirmed device time"
        }}
      </dt>
      <dd :title="duration(summedTime(report, basis))">
        {{
          report.hasObservations
            ? compactDuration(summedTime(report, basis))
            : "—"
        }}
      </dd>
    </div>
    <div>
      <dt>Confirmed context switches</dt>
      <dd>
        {{ report.hasObservations ? report.switches : "—" }}
      </dd>
    </div>
  </dl>
</template>

<style scoped src="./digital-page.css"></style>
