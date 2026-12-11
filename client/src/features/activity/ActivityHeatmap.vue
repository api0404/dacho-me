<script setup lang="ts">
import { computed } from "vue";
import { extendedNumber, heatmap, type ActivityDay } from "./model";

const props = defineProps<{ days: ActivityDay[]; timezone: string }>();
const cells = computed(() => heatmap(props.days, props.timezone));
const highest = computed(() =>
  Math.max(1, ...cells.value.flat().map((cell) => cell.average ?? 0)),
);
const weekday = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  timeZone: "UTC",
});
const labels = Array.from({ length: 7 }, (_, day) =>
  weekday.format(Date.UTC(2024, 0, day + 1)),
);
const clock = (hour: number) => String(hour).padStart(2, "0") + ":00";
const describe = (cell: { count: number; average: number | null }) =>
  cell.average === null
    ? "No complete observations"
    : `${extendedNumber.format(cell.average)} average steps · ${cell.count} hours`;
</script>

<template>
  <div
    class="activity-heatmap-scroll"
    role="region"
    aria-label="Scrollable weekday and hour heatmap"
    tabindex="0"
  >
    <table
      class="activity-heatmap"
      aria-label="Average steps by weekday and hour"
    >
      <thead>
        <tr>
          <td></td>
          <th v-for="hour in 24" :key="hour" scope="col">
            <span v-if="(hour - 1) % 4 === 0" aria-hidden="true">{{
              clock(hour - 1).slice(0, 2)
            }}</span>
            <span class="skeleton-status">{{ clock(hour - 1) }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in cells" :key="index">
          <th scope="row">{{ labels[index] }}</th>
          <td
            v-for="(cell, hour) in row"
            :key="hour"
            :title="labels[index] + ' ' + clock(hour) + ' · ' + describe(cell)"
          >
            <span
              class="activity-heat-cell"
              :class="{ 'heat-missing': cell.average === null }"
              :style="{
                '--heat':
                  (cell.average === null
                    ? 0
                    : 12 + (cell.average / highest) * 76) + '%',
              }"
            ></span>
            <span class="skeleton-status">{{ describe(cell) }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <p class="muted activity-heat-key">Outline: no complete data</p>
</template>
