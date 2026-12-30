<script setup lang="ts">
import { computed } from "vue";
import { lineSegments } from "../analytics/model";
import WidgetPlot from "./WidgetPlot.vue";
const props = defineProps<{
  values: (number | null)[];
  label: string;
  labels?: string[];
  unit?: string;
  /** A filled line without guides or dots. */
  area?: boolean;
}>();
const chart = computed(() => lineSegments(props.values, 200, 48));
const points = computed(() =>
  props.values.flatMap((v, i, all) =>
    v == null
      ? []
      : [
          {
            x: all.length === 1 ? 0.5 : i / (all.length - 1),
            y: 1 - (v - chart.value.lo) / (chart.value.hi - chart.value.lo),
            label: props.labels?.[i] || props.label,
            startsSegment: i === 0 || all[i - 1] == null,
            selected: props.area && i === all.length - 1,
            values: [
              new Intl.NumberFormat(undefined, {
                maximumFractionDigits: 2,
              }).format(v) + (props.unit ? " " + props.unit : ""),
            ],
          },
        ],
  ),
);
</script>
<template>
  <WidgetPlot
    v-if="points.length >= 2"
    :points="points"
    :label="label"
    :sparkline="area"
  />
</template>
