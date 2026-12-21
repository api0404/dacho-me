<script setup lang="ts">
import { duration, percent } from "./report-format";
import type { Report } from "./types";

const props = defineProps<{
  devices: Report["deviceStats"];
  basis: "estimated" | "confirmed";
}>();
type DeviceStat = Report["deviceStats"][number];
const deviceInferred = (d: DeviceStat) => d.inferredDeviceTime ?? 0;
const deviceUnresolved = (d: DeviceStat) =>
  Math.max(0, d.ambiguous - deviceInferred(d));
const deviceActive = (d: DeviceStat) =>
  d.active + (props.basis === "estimated" ? deviceInferred(d) : 0);

const elapsed = (device: DeviceStat) =>
  device.active + device.afk + device.ambiguous + device.unobserved;
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset digital-report-panel"
  >
    <h2>Device comparison &amp; coverage</h2>
    <p v-if="!devices?.length" class="muted">No devices in this selection.</p>
    <ul v-else class="tracker-distribution-list">
      <li v-for="d in devices" :key="d.id">
        <div class="tracker-entry">
          <strong>{{ d.label }}</strong>
          <strong>{{ duration(deviceActive(d)) }}</strong>
        </div>
        <div class="tracker-distribution-track" aria-hidden="true">
          <span
            class="digital-confirmed-fill"
            :style="{ width: percent(d.active, elapsed(d)) + '%' }"
          />
          <span
            :style="{
              width: percent(d.afk, elapsed(d)) + '%',
              background: '#88919f',
            }"
          />
          <span
            class="digital-inferred-fill"
            :style="{ width: percent(deviceInferred(d), elapsed(d)) + '%' }"
          />
          <span
            class="digital-unresolved-fill"
            :style="{ width: percent(deviceUnresolved(d), elapsed(d)) + '%' }"
          />
        </div>
        <small
          >{{ Math.round(d.coverage * 100) }}% observed ·
          {{ duration(d.afk) }} AFK · {{ duration(deviceInferred(d)) }} inferred
          · {{ duration(deviceUnresolved(d)) }} unresolved ·
          {{ duration(d.unobserved) }} unobserved</small
        >
      </li>
    </ul>
    <small
      >Unobserved time is unknown, not zero. Coverage is relative to elapsed
      selected calendar time.</small
    >
  </section>
</template>
