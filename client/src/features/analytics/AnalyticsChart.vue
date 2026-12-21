<script setup lang="ts">
import { computed } from "vue";
import { format, lineSegments, scatter, type Pair } from "./model";
const props = defineProps<{
  title: string;
  unit?: string;
  values?: (number | null)[];
  dates?: string[];
  pairs?: Pair[];
  xLabel?: string;
  yLabel?: string;
}>();
const line = computed(() => lineSegments(props.values ?? []));
const dots = computed(() => scatter(props.pairs ?? []));
const finitePoints = computed(
  () => props.values?.filter((v) => v !== null).length ?? 0,
);
</script>
<template>
  <figure class="analytics-chart">
    <figcaption>
      {{ title }} <span v-if="unit" class="muted">· {{ unit }}</span>
    </figcaption>
    <p v-if="pairs ? !pairs.length : !finitePoints" class="muted">
      No usable observations in this page.
    </p>
    <template v-else-if="pairs">
      <svg
        viewBox="0 0 620 270"
        role="img"
        :aria-label="title + ' scatterplot'"
      >
        <g transform="translate(68 16)">
          <path
            d="M0 0V190H520"
            fill="none"
            stroke="currentColor"
            opacity=".3"
          />
          <path
            d="M0 95H520M260 0V190"
            fill="none"
            stroke="currentColor"
            opacity=".1"
            stroke-dasharray="4 4"
          />
          <circle
            v-for="p in dots.points"
            :key="p.key"
            :cx="p.cx"
            :cy="p.cy"
            r="4"
            fill="var(--accent)"
            opacity=".8"
          >
            <title>{{ p.day }}: {{ format(p.x) }}, {{ format(p.y) }}</title>
          </circle>
          <g font-size="12" fill="currentColor">
            <text x="-8" y="5" text-anchor="end">{{ format(dots.ymax) }}</text>
            <text x="-8" y="194" text-anchor="end">
              {{ format(dots.ymin) }}
            </text>
            <text x="0" y="209">{{ format(dots.xmin) }}</text>
            <text x="520" y="209" text-anchor="end">
              {{ format(dots.xmax) }}
            </text>
            <text x="260" y="235" text-anchor="middle">{{ xLabel }}</text>
            <text
              transform="translate(-51 95) rotate(-90)"
              text-anchor="middle"
            >
              {{ yLabel }}
            </text>
          </g>
        </g>
      </svg>
    </template>
    <template v-else>
      <svg
        viewBox="0 0 620 228"
        role="img"
        :aria-label="title + ' time series'"
      >
        <g transform="translate(68 16)">
          <path
            d="M0 0V170H520"
            fill="none"
            stroke="currentColor"
            opacity=".3"
          />
          <path
            d="M0 85H520"
            fill="none"
            stroke="currentColor"
            opacity=".1"
            stroke-dasharray="4 4"
          />
          <g v-for="(segment, i) in line.segments" :key="i">
            <polyline
              :points="segment"
              fill="none"
              stroke="var(--accent)"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle
              v-for="(p, j) in segment.split(' ')"
              :key="j"
              :cx="p.split(',')[0]"
              :cy="p.split(',')[1]"
              r="2.5"
              fill="var(--accent)"
            />
          </g>
          <g font-size="12" fill="currentColor">
            <text x="-8" y="5" text-anchor="end">{{ format(line.hi) }}</text>
            <text x="-8" y="174" text-anchor="end">{{ format(line.lo) }}</text>
            <text x="0" y="193">{{ dates?.[0] }}</text>
            <text x="520" y="193" text-anchor="end">{{ dates?.at(-1) }}</text>
          </g>
        </g>
      </svg>
    </template>
  </figure>
</template>
