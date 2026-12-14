<script setup lang="ts">
import { computed, ref } from "vue";
import ChartInspection from "../../shared/ChartInspection.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import type { Summary } from "../nutrition/types";
import type { ActivityDay } from "../activity/model";
import type { Measurement } from "../weight/model";
import type { Session } from "../training/model";
import { weeklyOverview } from "./model";
const props = defineProps<{
  day: string;
  nutrition: Summary[];
  activity: ActivityDay[];
  measurements: Measurement[];
  sessions?: Session[];
  loading: boolean;
  error: boolean;
}>();
const expanded = ref(false);
const weeks = computed(() =>
  weeklyOverview(
    props.day,
    props.nutrition,
    props.activity,
    props.measurements,
    props.sessions,
  ),
);
const range = ref(4);
const selectedStart = ref("");
const ranges = [4, 8, 12].map((value) => ({
  value,
  label: `Last ${value} weeks`,
}));
const rows = computed(() =>
  weeks.value
    .slice(0, range.value)
    .map((row, index) => ({ ...row, previous: weeks.value[index + 1] }))
    .filter(
      (row) => row.foodDays || row.stepDays || row.weightDays || row.workouts,
    ),
);
const columns = [
  { key: "kcal", label: "Calories", unit: "kcal/day", changeUnit: " kcal/day" },
  { key: "steps", label: "Steps", unit: "per day", changeUnit: " steps/day" },
  { key: "kg", label: "Weight", unit: "avg. kg", changeUnit: " kg" },
  { key: "seconds", label: "Training", unit: "total time", changeUnit: "" },
] as const;
const integer = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
function duration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return (hours ? hours + "h " : "") + (minutes % 60) + "min";
}
function value(value: number | null, key: string) {
  return value == null
    ? "—"
    : key === "seconds"
      ? duration(value)
      : key === "kg"
        ? decimal.format(value)
        : integer.format(value);
}
function difference(
  current: number | null,
  previous: number | null,
  key: string,
) {
  if (current == null || previous == null) return "";
  const delta = current - previous;
  const rounded =
    key === "kg"
      ? Math.round(delta * 10) / 10
      : key === "seconds"
        ? Math.round(delta / 60)
        : Math.round(delta);
  if (!rounded) return "±0";
  return (
    (rounded > 0 ? "+" : "−") +
    (key === "seconds"
      ? duration(Math.abs(rounded) * 60)
      : key === "kg"
        ? decimal.format(Math.abs(rounded))
        : integer.format(Math.abs(rounded)))
  );
}
const chartWeeks = computed(() => weeks.value.slice(0, range.value).reverse());
const selectedIndex = computed(() => {
  const index = chartWeeks.value.findIndex(
    (week) => week.start === selectedStart.value,
  );
  return index < 0 ? chartWeeks.value.length - 1 : index;
});
const selectedWeek = computed(() => chartWeeks.value[selectedIndex.value]);
const previousWeek = computed(
  () => weeks.value[range.value - selectedIndex.value],
);
const position = (index: number) => (index * 100) / (range.value - 1);
const selectedX = computed(() => position(selectedIndex.value));
const weekLabel = (week: { week: number }) => "KW" + week.week;
const weekOptions = computed(() =>
  weeks.value.slice(0, range.value).map((week) => ({
    value: week.start,
    label: weekLabel(week) + " · " + dates(week.start, week.end),
  })),
);
const ticks = computed(() =>
  chartWeeks.value
    .map((week, index) => ({
      label: weekLabel(week),
      position: position(index),
      selected: index === selectedIndex.value,
      visible:
        range.value === 4 ||
        index === range.value - 1 ||
        index % (range.value / 2) === 0,
    }))
    .filter((tick) => tick.visible),
);
const trends = computed(() =>
  columns.map((column) => {
    const values = chartWeeks.value.map((week) => week[column.key]);
    const observed = values.filter((item) => item !== null);
    const low = Math.min(...observed),
      high = Math.max(...observed);
    const path = values.flatMap((item, index) =>
      item === null
        ? []
        : [
            {
              x: position(index),
              y: high === low ? 15 : 27 - ((item - low) * 24) / (high - low),
              startsSegment: index === 0 || values[index - 1] === null,
              selected: index === selectedIndex.value,
              label:
                weekLabel(chartWeeks.value[index]) +
                " · " +
                dates(
                  chartWeeks.value[index].start,
                  chartWeeks.value[index].end,
                ),
              values: [value(item, column.key) + column.changeUnit],
            },
          ],
    );
    const current = selectedWeek.value[column.key];
    const previous = previousWeek.value[column.key];
    const change = difference(current, previous, column.key);
    return {
      ...column,
      current,
      change: change && change + column.changeUnit,
      points: path,
      inspection: path.map((point) => ({
        ...point,
        x: point.x / 100,
        y: point.y / 30,
      })),
      line: path
        .map(
          (point) => `${point.startsSegment ? "M" : "L"} ${point.x} ${point.y}`,
        )
        .join(" "),
    };
  }),
);
const dates = (start: string, end: string) => {
  const format = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return (
    format.format(new Date(start + "T12:00:00Z")) +
    "–" +
    format.format(new Date(end + "T12:00:00Z"))
  );
};
</script>
<template>
  <article
    class="home-card home-weekly"
    aria-labelledby="weekly-title"
    :aria-busy="loading"
  >
    <div class="home-weekly-heading">
      <h2 id="weekly-title">Weekly trends</h2>
      <PeriodSelector
        v-model="range"
        :options="ranges"
        label="Weekly trend range"
      />
    </div>
    <label v-if="rows.length" class="weekly-reading-week">
      Week shown
      <PeriodSelector
        :model-value="selectedWeek.start"
        :options="weekOptions"
        label="Week shown"
        @update:model-value="selectedStart = $event"
      />
    </label>
    <dl v-if="rows.length" class="weekly-trends">
      <div v-for="trend in trends" :key="trend.key" class="weekly-trend">
        <dt>
          {{ trend.label }} <small>{{ trend.unit }}</small>
        </dt>
        <dd
          class="weekly-trend-current"
          :class="{ 'weekly-trend-missing': trend.current === null }"
        >
          {{
            trend.current === null ? "No data" : value(trend.current, trend.key)
          }}
        </dd>
        <dd class="weekly-trend-chart">
          <div class="weekly-trend-plot">
            <ChartInspection
              :points="trend.inspection"
              :label="trend.label + ' by week'"
            >
              <svg
                viewBox="0 0 100 30"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <line
                  :x1="selectedX"
                  :x2="selectedX"
                  y1="0"
                  y2="30"
                  class="weekly-selected-line"
                />
                <path
                  :d="trend.line"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  vector-effect="non-scaling-stroke"
                />
                <circle
                  v-for="point in trend.points"
                  :key="point.x"
                  :cx="point.x"
                  :cy="point.y"
                  :r="point.selected ? 1.6 : 1"
                  fill="currentColor"
                ></circle>
              </svg>
            </ChartInspection>
            <div class="weekly-trend-axis">
              <span
                v-for="tick in ticks"
                :key="tick.position"
                :class="{ 'weekly-selected-tick': tick.selected }"
                :style="{ left: tick.position + '%' }"
                >{{ tick.label }}</span
              >
            </div>
          </div>
          <small v-if="!loading && trend.change" class="weekly-trend-change">
            {{ trend.change }} <span>vs {{ weekLabel(previousWeek) }}</span>
          </small>
        </dd>
      </div>
    </dl>
    <p v-else class="home-note">
      {{ loading ? "Loading weekly records…" : "No weekly records yet." }}
    </p>
    <p v-if="error" class="home-note" role="status">
      Some records could not refresh. Showing available data.
    </p>
    <button
      class="home-weekly-toggle"
      type="button"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? "Hide weekly breakdown" : "View weekly breakdown"
      }}<AppIcon :name="expanded ? 'minus' : 'right'" :size="14" />
    </button>
    <table
      v-if="expanded && rows.length"
      role="table"
      aria-label="Weekly averages and total training time"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">Week</th>
          <th
            v-for="column in columns"
            :key="column.key"
            scope="col"
            role="columnheader"
          >
            <span class="weekly-column-label">{{ column.label }}</span>
            <small class="weekly-column-unit">{{ column.unit }}</small>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr v-for="row in rows" :key="row.start" role="row">
          <th
            scope="row"
            role="rowheader"
            :title="row.year + ' · ' + dates(row.start, row.end)"
          >
            KW{{ row.week }}<small>{{ dates(row.start, row.end) }}</small>
          </th>
          <td v-for="column in columns" :key="column.key" role="cell">
            <span class="weekly-compact-label" aria-hidden="true">{{
              column.label
            }}</span>
            <span class="weekly-value">{{
              value(row[column.key], column.key)
            }}</span>
            <small
              v-if="
                !loading &&
                difference(
                  row[column.key],
                  row.previous[column.key],
                  column.key,
                )
              "
              :aria-label="
                'Change from previous week: ' +
                difference(
                  row[column.key],
                  row.previous[column.key],
                  column.key,
                )
              "
              >{{
                difference(
                  row[column.key],
                  row.previous[column.key],
                  column.key,
                )
              }}</small
            >
            <small class="home-weekly-coverage">{{
              column.key === "kcal"
                ? row.foodDays + "/7 days"
                : column.key === "steps"
                  ? row.stepDays + "/7 days"
                  : column.key === "kg"
                    ? row.weightDays + "/7 days"
                    : row.workouts == null
                      ? "No data"
                      : row.workouts + " sessions"
            }}</small>
          </td>
        </tr>
      </tbody>
    </table>
  </article>
</template>
<style scoped>
.home-weekly {
  min-width: 0;
}
.home-weekly-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.home-weekly-heading h2 {
  margin: 0;
  font-size: var(--home-title-size, 1rem);
  font-weight: 550;
}
.home-weekly
  :is(.home-weekly-heading, .weekly-reading-week)
  :deep(.date-filter) {
  inline-size: auto;
  max-inline-size: 100%;
}
.home-weekly :is(.home-weekly-heading, .weekly-reading-week) :deep(select) {
  font-size: 0.8rem;
}
.weekly-reading-week {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-block-end: 12px;
  color: var(--muted);
  font-size: 0.8rem;
}
.weekly-trends {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--home-space-lg, 16px) clamp(14px, 2.4cqi, 30px);
  margin: 4px 0 8px;
  flex: 1;
  align-content: space-evenly;
}
.weekly-trend {
  min-width: 0;
  font-size: 0.85rem;
}
.weekly-trend dd {
  margin-inline-start: 0;
}
.weekly-trend dt small {
  margin-block: 0;
}
.weekly-trend-current {
  font-size: 1.13rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  min-height: 1.7em;
}
.weekly-trend-missing {
  color: var(--muted);
  font-size: 0.85rem;
  min-height: 2.26em;
  font-weight: 400;
}
.weekly-trend-plot {
  margin: 6px 12px 0;
}
.weekly-trend svg {
  display: block;
  width: 100%;
  height: 38px;
  overflow: visible;
  color: var(--home-trend-ink);
}
.weekly-selected-line {
  stroke: var(--muted);
  stroke-dasharray: 2 3;
  vector-effect: non-scaling-stroke;
}
.weekly-trend-axis {
  position: relative;
  font-size: 0.66rem;
  color: var(--muted);
  height: 1.4em;
  font-variant-numeric: tabular-nums;
}
.weekly-trend-axis span {
  position: absolute;
  transform: translateX(-50%);
  white-space: nowrap;
}
.weekly-selected-tick {
  color: var(--text);
  font-weight: 600;
}
.weekly-trend .weekly-trend-change {
  color: var(--text);
  font-size: 0.77rem;
}
.weekly-trend-change span {
  color: var(--muted);
  white-space: nowrap;
}
@container (max-width: 640px) {
  .weekly-trends {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (max-width: 240px) {
  .weekly-trends {
    grid-template-columns: minmax(0, 1fr);
  }
}

table {
  margin-block-start: 12px;
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 0.82rem;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 10px 3px;
  text-align: right;
  vertical-align: top;
  overflow-wrap: anywhere;
}
tr > :first-child {
  text-align: left;
  width: 16%;
  padding-left: 0;
}
tr > :last-child {
  padding-right: 0;
  width: 26%;
}
thead th {
  color: var(--muted);
  font-size: 0.75rem;
  font-weight: 500;
  padding-top: 0;
  padding-bottom: 8px;
}
.weekly-column-label {
  display: block;
  color: var(--text);
}
thead .weekly-column-unit {
  font-size: 0.66rem;
  margin-top: 2px;
}
tbody tr {
  border-top: 1px solid var(--line);
}
tbody th {
  font-weight: 500;
}
.weekly-value {
  white-space: nowrap;
}
.weekly-compact-label {
  display: none;
}
small {
  display: block;
  color: var(--muted);
  font-size: 0.68rem;
  line-height: 1.4;
  font-weight: 400;
  margin-top: 2px;
}
.home-weekly-coverage {
  margin-top: 4px;
}
.home-weekly .home-note {
  font-size: 0.72rem;
  line-height: 1.45;
}
.home-weekly .home-weekly-toggle {
  margin-top: 10px;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 10px;
  font-size: 0.8rem;
  border-color: var(--line);
}
@media (max-width: 350px) {
  table {
    font-size: 0.75rem;
  }
  th,
  td {
    padding-inline: 2px;
  }
  thead th {
    font-size: 0.69rem;
  }
  thead .weekly-column-unit,
  small {
    font-size: 0.63rem;
  }
}
@container (max-width: 249px) {
  .home-weekly-heading {
    flex-wrap: wrap;
    gap: 2px 8px;
  }
  table,
  tbody {
    display: block;
  }
  thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  tbody tr {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 8px;
    padding: 8px 0;
  }
  tbody th {
    grid-column: 1 / -1;
  }
  tbody tr > :is(th, td) {
    padding: 0;
    text-align: start;
  }
  tbody tr > :is(:first-child, :last-child) {
    width: auto;
  }
  .weekly-compact-label {
    display: block;
    color: var(--muted);
    font-size: 0.7rem;
  }
  .weekly-value {
    white-space: normal;
  }
}
@container (max-width: 155px) {
  tbody tr {
    grid-template-columns: minmax(0, 1fr);
  }
  tbody td {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 4px;
    align-items: baseline;
  }
  tbody td small {
    grid-column: 2;
    text-align: end;
  }
  .weekly-value {
    text-align: end;
  }
}
</style>
