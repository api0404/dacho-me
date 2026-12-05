<script setup lang="ts">
import { computed, ref } from "vue";
import type { Summary } from "../nutrition/types";
import type { ActivityDay } from "../activity/model";
import type { Measurement } from "../weight/model";
import type { Session } from "../training/model";
import { weeklyOverview } from "./model";
const props = defineProps<{ day: string; nutrition: Summary[]; activity: ActivityDay[]; measurements: Measurement[]; sessions?: Session[]; loading: boolean; error: boolean }>();
const expanded = ref(false);
const weeks = computed(() => weeklyOverview(props.day, props.nutrition, props.activity, props.measurements, props.sessions));
const rows = computed(() => weeks.value.slice(0, expanded.value ? 12 : 4).map((row, index) => ({ ...row, previous: weeks.value[index + 1] })).filter(row => row.foodDays || row.stepDays || row.weightDays || row.workouts));
const columns = [
  { key: "kcal", label: "Calories", unit: "kcal/day" },
  { key: "steps", label: "Steps", unit: "per day" },
  { key: "kg", label: "Weight", unit: "avg. kg" },
  { key: "seconds", label: "Training", unit: "total time" },
] as const;
const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
function duration(seconds: number) { const minutes = Math.round(seconds / 60); const hours = Math.floor(minutes / 60); return (hours ? hours + "h " : "") + minutes % 60 + "min"; }
function value(value: number | null, key: string) { return value == null ? "—" : key === "seconds" ? duration(value) : key === "kg" ? decimal.format(value) : integer.format(value); }
function difference(current: number | null, previous: number | null, key: string) {
  if (current == null || previous == null) return "";
  const delta = current - previous;
  const rounded = key === "kg" ? Math.round(delta * 10) / 10 : key === "seconds" ? Math.round(delta / 60) : Math.round(delta);
  if (!rounded) return "±0";
  return (rounded > 0 ? "+" : "−") + (key === "seconds" ? duration(Math.abs(rounded) * 60) : key === "kg" ? decimal.format(Math.abs(rounded)) : integer.format(Math.abs(rounded)));
}
const dates = (start: string, end: string) => {
  const format = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  return format.format(new Date(start + "T12:00:00Z")) + "–" + format.format(new Date(end + "T12:00:00Z"));
};
</script>
<template>
  <article class="home-card home-weekly" aria-labelledby="weekly-title" :aria-busy="loading">
    <div class="home-weekly-heading"><h2 id="weekly-title">{{ expanded ? 'Weekly history' : 'Last 4 weeks' }}</h2><span>Mon–Sun</span></div>
    <table v-if="rows.length" role="table" aria-label="Weekly averages and total training time">
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">Week</th>
          <th v-for="column in columns" :key="column.key" scope="col" role="columnheader">
            <span class="weekly-column-label">{{ column.label }}</span>
            <small class="weekly-column-unit">{{ column.unit }}</small>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup"><tr v-for="row in rows" :key="row.start" role="row">
        <th scope="row" role="rowheader" :title="row.year + ' · ' + dates(row.start, row.end)">KW{{ row.week }}<small v-if="expanded">{{ dates(row.start, row.end) }}</small></th>
        <td v-for="column in columns" :key="column.key" role="cell">
          <span class="weekly-compact-label" aria-hidden="true">{{ column.label }}</span>
          <span class="weekly-value">{{ value(row[column.key], column.key) }}</span>
          <small v-if="!loading && difference(row[column.key], row.previous[column.key], column.key)" :aria-label="'Change from previous week: ' + difference(row[column.key], row.previous[column.key], column.key)">{{ difference(row[column.key], row.previous[column.key], column.key) }}</small>
          <small v-if="expanded" class="home-weekly-coverage">{{ column.key === 'kcal' ? row.foodDays + '/7 days' : column.key === 'steps' ? row.stepDays + '/7 days' : column.key === 'kg' ? row.weightDays + '/7 days' : row.workouts == null ? 'No data' : row.workouts + ' sessions' }}</small>
        </td>
      </tr></tbody>
    </table>
    <p v-if="!rows.length" class="home-note">{{ loading ? "Loading weekly records…" : "No weekly records yet." }}</p>
    <p v-if="error" class="home-note" role="status">Some records could not refresh. Showing available data.</p>
    <button class="home-weekly-toggle" type="button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? 'Show 4 weeks' : 'Show 12 weeks & coverage' }}</button>
  </article>
</template>
<style scoped>
.home-weekly { min-width: 0; }
.home-weekly-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.home-weekly-heading h2 { margin: 0; font-size: 1rem; font-weight: 550; }
.home-weekly-heading > span { color: var(--muted); font-size: .75rem; white-space: nowrap; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: .82rem; font-variant-numeric: tabular-nums; }
th, td { padding: 10px 3px; text-align: right; vertical-align: top; overflow-wrap: anywhere; }
tr > :first-child { text-align: left; width: 16%; padding-left: 0; }
tr > :last-child { padding-right: 0; width: 26%; }
thead th { color: var(--muted); font-size: .75rem; font-weight: 500; padding-top: 0; padding-bottom: 8px; }
.weekly-column-label { display: block; color: var(--text); }
thead .weekly-column-unit { font-size: .66rem; margin-top: 2px; }
tbody tr { border-top: 1px solid var(--line); }
tbody th { font-weight: 500; }
.weekly-value { white-space: nowrap; }
.weekly-compact-label { display: none; }
small { display: block; color: var(--muted); font-size: .68rem; line-height: 1.4; font-weight: 400; margin-top: 2px; }
.home-weekly-coverage { margin-top: 4px; }
.home-weekly .home-note { font-size: .72rem; line-height: 1.45; }
.home-weekly .home-weekly-toggle { margin-top: 10px; min-height: 44px; padding: 6px 10px; font-size: .8rem; border-color: var(--line); }
@media (max-width:350px) { table { font-size: .75rem; } th, td { padding-inline: 2px; } thead th { font-size: .69rem; } thead .weekly-column-unit, small { font-size: .63rem; } }
@container (max-width: 249px) {
  .home-weekly-heading { flex-wrap: wrap; gap: 2px 8px; }
  table, tbody { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tbody tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 8px; padding: 8px 0; }
  tbody th { grid-column: 1 / -1; }
  tbody tr > :is(th, td) { padding: 0; text-align: start; }
  tbody tr > :is(:first-child, :last-child) { width: auto; }
  .weekly-compact-label { display: block; color: var(--muted); font-size: .7rem; }
  .weekly-value { white-space: normal; }
}
@container (max-width: 155px) {
  tbody tr { grid-template-columns: minmax(0, 1fr); }
  tbody td { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 4px; align-items: baseline; }
  tbody td small { grid-column: 2; text-align: end; }
  .weekly-value { text-align: end; }
}
</style>
