<script setup lang="ts">
import { computed, ref } from "vue";
import {
  liftCardTitle,
  liftPerformance,
  liftStatEntries,
  type LiftCardDetails,
} from "../../../../server/src/domains/fitness-media/lift-card";
import "../../../../server/templates/lift-card.css";
import type { Item } from "./model";

const props = defineProps<{
  item: Item;
  details: LiftCardDetails;
  caption: string;
  day?: string | null;
}>();
const title = computed(() => liftCardTitle(props.details.title));
const performance = computed(() =>
  props.details.lift ? liftPerformance(props.details.lift) : [],
);
const stats = computed(() => liftStatEntries(props.details.stats));
const dateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "long",
  timeZone: "UTC",
});
const failed = ref(false);
</script>

<template>
  <article class="lift-card lift-card-preview" aria-label="Public preview">
    <header class="lift-card-header">
      <p class="lift-card-label">{{ details.pr || "Training lift" }}</p>
      <p v-if="performance.length" class="lift-card-performance">
        <span class="lift-card-sr">{{ details.lift }}</span>
        <template v-for="(group, index) in performance" :key="index">
          <span v-if="index" class="lift-card-operator" aria-hidden="true"
            >×</span
          >
          <span class="lift-card-group" aria-hidden="true">
            <span
              v-for="(part, partIndex) in group"
              :key="partIndex"
              :class="'lift-card-' + part.role"
              >{{ part.text }}</span
            >
          </span>
        </template>
      </p>
      <h3 class="lift-card-title">{{ title }}</h3>
      <time v-if="day" class="lift-card-date" :datetime="day">{{
        dateFormatter.format(new Date(day))
      }}</time>
    </header>
    <video
      v-if="!failed"
      class="lift-card-player"
      :src="item.mediaUrl"
      :poster="item.posterUrl ?? undefined"
      :aria-label="title"
      controls
      playsinline
      preload="metadata"
      @error="failed = true"
    />
    <p v-else class="muted">
      Preview unavailable. <a :href="item.downloadUrl">Download file</a>
    </p>
    <dl v-if="stats.length" class="lift-card-stats">
      <div v-for="stat in stats" :key="stat.key" class="lift-card-stat">
        <dt>{{ stat.label }}</dt>
        <dd>{{ stat.value }}</dd>
      </div>
    </dl>
    <p v-if="caption" class="lift-card-caption">{{ caption }}</p>
    <footer class="lift-card-brand">dacho.me</footer>
  </article>
</template>

<style scoped>
.lift-card-preview {
  --lift-player-max: min(42svh, 27rem);
  padding-block: 14px 18px;
}
</style>
