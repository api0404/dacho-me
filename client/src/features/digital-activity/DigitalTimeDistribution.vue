<script setup lang="ts">
import { computed } from "vue";
import { duration, percent } from "./report-format";
import type { Report } from "./types";

const props = defineProps<{
  report: Report;
  basis: "estimated" | "confirmed";
  total: number;
}>();
const group = defineModel<"Category" | "App" | "Domain">("group", {
  required: true,
});
const emit = defineEmits<{
  categorize: [kind: "app" | "domain", name: string];
}>();
const groups = ["Category", "App", "Domain"] as const;
const ranks = computed(() => {
  const report = props.report;
  const confirmed = {
    Category: report.categories,
    App: report.apps,
    Domain: report.domains,
  }[group.value];
  if (props.basis === "confirmed") return confirmed;
  const inferred = {
    Category: report.inferredCategories,
    App: report.inferredApps,
    Domain: report.inferredDomains,
  }[group.value];
  const totals = new Map<string, number>();
  for (const item of [...confirmed, ...(inferred ?? [])])
    totals.set(item.name, (totals.get(item.name) ?? 0) + item.milliseconds);
  return [...totals]
    .map(([name, milliseconds]) => ({ name, milliseconds }))
    .sort(
      (a, b) => b.milliseconds - a.milliseconds || a.name.localeCompare(b.name),
    );
});

const palette = [
  "#769bc9",
  "#79a98f",
  "#b69156",
  "#a58abf",
  "#c88383",
  "#779ca6",
];
const rankColor = (name: string) =>
  palette[
    Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) %
      palette.length
  ];
</script>

<template>
  <div
    class="tracker-analysis-block digital-report-panel"
    role="region"
    aria-label="Time distribution"
  >
    <div class="tracker-entry">
      <h2>Time distribution</h2>
      <div class="tracker-segment" role="group" aria-label="Group time by">
        <button
          v-for="mode in groups"
          :key="mode"
          :aria-pressed="group === mode"
          type="button"
          @click="group = mode"
        >
          {{ mode }}
        </button>
      </div>
    </div>
    <p v-if="!ranks.length" class="muted">
      {{
        basis === "confirmed"
          ? "No confirmed active data."
          : "No estimated active data."
      }}
    </p>
    <ul v-else class="tracker-distribution-list">
      <li v-for="item in ranks.slice(0, 15)" :key="item.name">
        <div class="tracker-entry">
          <button
            v-if="group !== 'Category'"
            type="button"
            class="digital-category-trigger tracker-distribution-label"
            :aria-label="'Categorize ' + item.name"
            aria-haspopup="dialog"
            @click="
              emit('categorize', group === 'App' ? 'app' : 'domain', item.name)
            "
          >
            <i
              class="digital-rank-dot"
              :style="{ background: rankColor(item.name) }"
            />{{ item.name }} <small>· Category</small></button
          ><span v-else class="tracker-distribution-label"
            ><i
              class="digital-rank-dot"
              :style="{ background: rankColor(item.name) }"
            />{{ item.name }}</span
          ><strong>{{ duration(item.milliseconds) }}</strong>
        </div>
        <div class="tracker-distribution-track" aria-hidden="true">
          <span
            :style="{
              width: percent(item.milliseconds, total) + '%',
              background: rankColor(item.name),
            }"
          />
        </div>
      </li>
    </ul>
    <small
      >Share of {{ basis }} active device time. Domains enrich application time
      rather than adding to it. Select App or Domain to assign a
      category.</small
    >
  </div>
</template>

<style scoped>
.digital-rank-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  vertical-align: 1px;
  margin-inline-end: 4px;
}
</style>
