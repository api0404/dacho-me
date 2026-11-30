<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { Session } from "../training/model";
import { bucketLabels, stepState, workoutsInHour, type ActivityDay } from "./model";

const props = defineProps<{ day: ActivityDay; timezone: string; sessions: Session[] }>();
const selected = ref(0);
const chart = ref<HTMLElement>();
const labels = computed(() => bucketLabels(props.timezone, props.day.buckets));
const workouts = computed(() => props.day.buckets.map(bucket => workoutsInHour(props.sessions, bucket)));
const peak = computed(() => Math.max(1, ...props.day.buckets.map(bucket => bucket.steps ?? 0)));
watch(() => props.day.day, () => {
  const first = props.day.buckets.findIndex(bucket => bucket.steps !== null);
  selected.value = Math.max(0, first);
}, { immediate: true });

function move(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const last = props.day.buckets.length - 1;
  const requested = event.key === "Home" ? 0 : event.key === "End" ? last :
    selected.value + (event.key === "ArrowLeft" ? -1 : 1);
  selected.value = Math.min(last, Math.max(0, requested));
  chart.value?.querySelectorAll("button")[selected.value]?.focus();
}
</script>

<template>
  <figure class="activity-hourly">
    <div ref="chart" class="activity-hour-scroll" role="group" aria-label="Steps by hour" @keydown="move">
      <button v-for="(hour, index) in day.buckets" :key="hour.start" class="activity-hour"
        :class="{ 'has-workout': workouts[index].length, 'hour-partial': hour.steps !== null && !hour.complete }"
        type="button" :tabindex="index === selected ? 0 : -1" :aria-pressed="index === selected"
        :aria-label="[labels[index], stepState(hour), ...workouts[index]].join(', ')"
        @click="selected = index" @focus="selected = index">
        <span class="activity-hour-track" aria-hidden="true">
          <span v-if="hour.steps !== null" class="activity-hour-bar"
            :style="{ '--bar-height': (hour.steps / peak * 100) + '%' }"></span>
          <span v-else class="activity-hour-missing"></span>
        </span>
        <span class="activity-hour-label" aria-hidden="true">{{ labels[index]?.slice(0, 5) }}</span>
      </button>
    </div>
    <figcaption v-if="day.buckets[selected]" aria-live="polite">
      <strong>{{ labels[selected] }}</strong> · {{ stepState(day.buckets[selected]) }}
      <span v-if="workouts[selected].length"> · {{ workouts[selected].join(', ') }}</span>
    </figcaption>
    <p v-if="workouts.some(hours => hours.length)" class="muted activity-workout-key">Marked hours overlap a workout or contain its recorded start or end.</p>
  </figure>
</template>
