<script setup lang="ts">
import WidgetProgress from "./WidgetProgress.vue";
import type { WidgetRow } from "./widgetModels";
defineProps<{
  rows: WidgetRow[];
  kind?: "workout" | "meal" | "journal" | "milestone" | "ranking";
  /** Rows after this count keep their space but are hidden. */
  visible?: number;
}>();
</script>
<template>
  <component
    :is="kind === 'ranking' ? 'ol' : 'ul'"
    class="widget-record-list"
    :class="[
      'widget-record-' + (kind || 'plain'),
      { 'widget-rank-list': kind === 'ranking' },
    ]"
  >
    <li
      v-for="(row, index) in rows"
      :key="index"
      :class="{ 'widget-record-hidden': visible != null && index >= visible }"
    >
      <component
        :is="row.href ? 'a' : 'div'"
        :href="row.href"
        class="widget-record-line"
      >
        <span
          v-if="kind === 'workout' || kind === 'ranking'"
          class="widget-record-index"
          >{{ index + 1 }}</span
        >
        <div class="widget-record-copy">
          <strong>{{ row.label }}</strong>
          <small v-if="row.secondary">{{ row.secondary }}</small>
        </div>
        <span class="widget-record-value">{{ row.value }}</span>
      </component>
      <WidgetProgress
        v-if="row.fraction != null"
        :class="{ 'widget-rank-track': kind === 'ranking' }"
        :value="row.fraction"
        :label="
          kind === 'ranking'
            ? row.label +
              ' · ' +
              Math.round(row.fraction * 100) +
              '% of ranked time'
            : row.label
        "
        :accent="row.accent"
      />
    </li>
  </component>
</template>
