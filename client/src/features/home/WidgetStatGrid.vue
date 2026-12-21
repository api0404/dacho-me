<script setup lang="ts">
import type { WidgetRow } from "./widgetModels";
import WidgetProgress from "./WidgetProgress.vue";
withDefaults(
  defineProps<{
    rows: WidgetRow[];
    variant?: "stats" | "macros" | "preview";
  }>(),
  { variant: "stats" },
);
</script>
<template>
  <dl
    class="widget-stat-grid"
    :class="{
      'widget-macro-grid': variant === 'macros',
      'widget-stat-preview': variant === 'preview',
    }"
  >
    <div v-for="row in rows" :key="row.label" class="widget-stat">
      <dt>{{ row.label }}</dt>
      <dd>
        {{ row.amount ?? row.value
        }}<small v-if="row.unit && (row.amount ?? row.value) !== '—'">{{
          row.unit
        }}</small>
      </dd>
      <small v-if="row.secondary" class="widget-stat-secondary">{{
        row.secondary
      }}</small>
      <WidgetProgress
        v-if="row.fraction != null"
        :value="row.fraction"
        :label="row.label + ' progress'"
        :accent="row.accent"
      />
    </div>
  </dl>
</template>
