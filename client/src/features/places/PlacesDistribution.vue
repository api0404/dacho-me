<script setup lang="ts">
import { computed, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { duration, type Analysis, type Zone } from "./model";
import { categoryIcon } from "./zone-appearance";
const props = defineProps<{ analysis: Analysis; zones: Zone[] }>();
const group = ref<"Category" | "Zone">("Category");
const rows = computed(() =>
  group.value === "Category"
    ? props.analysis.byCategory.map((item) => ({
        key: item.name,
        name: item.name,
        duration: item.duration,
        icon: categoryIcon(item.name),
        color:
          props.zones.find(
            (zone) =>
              zone.category === item.name &&
              props.analysis.byZone.some((row) => row.id === zone.id),
          )?.color ?? "#769bc9",
        detail: "",
      }))
    : props.analysis.byZone.map((item) => {
        const zone = props.zones.find((zone) => zone.id === item.id);
        return {
          key: item.id,
          name: item.name,
          duration: item.duration,
          icon: zone?.icon ?? categoryIcon(item.category),
          color: zone?.color ?? "#769bc9",
          detail:
            item.count +
            " visits · " +
            duration(item.average) +
            " average" +
            (item.arrival && item.departure
              ? " · Typically " + item.arrival + "–" + item.departure
              : ""),
        };
      }),
);
const total = computed(() =>
  rows.value.reduce((sum, item) => sum + item.duration, 0),
);
</script>
<template>
  <div
    class="places-analysis-block"
    role="region"
    aria-label="Time distribution"
  >
    <div class="places-entry">
      <h2>Time distribution</h2>
      <div class="places-segment" role="group" aria-label="Group time by">
        <button
          v-for="mode in ['Category', 'Zone'] as const"
          :key="mode"
          type="button"
          :aria-pressed="group === mode"
          @click="group = mode"
        >
          {{ mode }}
        </button>
      </div>
    </div>
    <p v-if="!rows.length" class="muted">No time recorded at places.</p>
    <ul v-else class="places-distribution-list">
      <li v-for="item in rows" :key="item.key">
        <div class="places-entry">
          <span class="places-distribution-label"
            ><AppIcon
              :name="item.icon"
              :size="18"
              :style="{ color: item.color }"
            />{{ item.name }}</span
          ><strong>{{ duration(item.duration) }}</strong>
        </div>
        <div class="places-distribution-track" aria-hidden="true">
          <span
            :style="{
              width: (total ? (item.duration / total) * 100 : 0) + '%',
              background: item.color,
            }"
          ></span>
        </div>
        <small v-if="item.detail">{{ item.detail }}</small>
      </li>
    </ul>
  </div>
</template>
