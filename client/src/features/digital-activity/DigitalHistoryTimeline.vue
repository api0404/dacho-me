<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { duration } from "./report-format";
import {
  categoryFor,
  filterTimeline,
  groupByHour,
  noTimelineFilters,
  observedIdentity,
  uncertaintyLabel,
  uniqueNames,
  type TimelineFilters,
} from "./activity-model";
import type { Rule, Span } from "./types";

const props = defineProps<{
  spans: Span[];
  rules: Rule[];
  zone: string;
  deviceName: (id: string) => string;
  clock: (value: number) => string;
}>();
const filters = defineModel<TimelineFilters>("filters", { required: true });
const emit = defineEmits<{ categorize: [span: Span] }>();
const pageSize = 80;
const limit = ref(pageSize);
const observed = computed(() => props.spans.filter(observedIdentity));
const apps = computed(() => uniqueNames(observed.value.map((s) => s.app)));
const domains = computed(() =>
  uniqueNames(observed.value.map((s) => s.domain)),
);
const categories = computed(() =>
  uniqueNames(
    observed.value.map((s) => categoryFor(props.rules, s.app, s.domain)),
  ),
);
const rows = computed(() =>
  filterTimeline(props.spans, props.rules, filters.value),
);
const groups = computed(() => groupByHour(rows.value, props.zone, limit.value));
watch(
  filters,
  () => {
    limit.value = pageSize;
  },
  { deep: true },
);
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
  >
    <div class="tracker-entry">
      <h2>Timeline</h2>
      <small>Newest first</small>
    </div>
    <details class="digital-timeline-filters">
      <summary>Timeline filters</summary>
      <div class="tracker-form">
        <label
          >Application<select v-model="filters.app" aria-label="Application">
            <option value="">All applications</option>
            <option v-for="name in apps" :key="name" :value="name">
              {{ name }}
            </option>
          </select></label
        >
        <label
          >Domain<select v-model="filters.domain" aria-label="Domain">
            <option value="">All domains</option>
            <option v-for="name in domains" :key="name" :value="name">
              {{ name }}
            </option>
          </select></label
        >
        <label
          >Category<select v-model="filters.category" aria-label="Category">
            <option value="">All categories</option>
            <option v-for="name in categories" :key="name" :value="name">
              {{ name }}
            </option>
          </select></label
        >
        <label class="tracker-check"
          ><input v-model="filters.shortUncertain" type="checkbox" />Show short
          uncertain intervals</label
        >
        <button type="button" @click="filters = noTimelineFilters()">
          Reset timeline filters
        </button>
      </div>
    </details>
    <small v-if="!filters.shortUncertain"
      >Uncertain intervals under 1 min (except inferred) are hidden from this
      list only.</small
    >
    <p v-if="!rows.length" class="muted">
      No matching observations in this range.
    </p>
    <div v-for="hour in groups" :key="hour.key" class="digital-hour">
      <div class="tracker-entry">
        <strong>{{ hour.label }}</strong><small
          >{{ duration(hour.active) }} confirmed<template v-if="hour.inferred">
            · {{ duration(hour.inferred) }} inferred</template
          >
          · entries starting this hour</small
        >
      </div>
      <ol class="tracker-history-timeline">
        <li v-for="span in hour.spans" :key="span.device + ':' + span.start">
          <small class="tracker-history-time">{{
            clock(span.start)
          }}</small><span class="tracker-history-icon"
            ><AppIcon
              :name="
                span.state === 'active'
                  ? 'activity'
                  : span.state === 'afk'
                    ? 'clock'
                    : 'history'
              "
              :size="19"
          /></span>
          <div class="tracker-history-event">
            <button
              v-if="span.state !== 'afk' && (span.domain || span.app)"
              type="button"
              class="digital-category-trigger"
              :aria-label="'Categorize ' + (span.domain || span.app)"
              aria-haspopup="dialog"
              @click="emit('categorize', span)"
            >
              <strong>{{ span.domain || span.app }}</strong></button
            ><strong v-else>{{
              span.state === "active"
                ? "Activity"
                : span.state === "afk"
                  ? "AFK"
                  : uncertaintyLabel(span)
            }}</strong
            ><small
              >{{ deviceName(span.device) }} ·
              {{ duration(span.end - span.start) }} ·
              {{ clock(span.end) }}</small
            ><small v-if="span.state === 'unknown' && span.app">{{
              uncertaintyLabel(span)
            }}</small>
            <small v-if="observedIdentity(span)">{{
              categoryFor(rules, span.app, span.domain)
            }}</small>
          </div>
        </li>
      </ol>
    </div>
    <button v-if="rows.length > limit" type="button" @click="limit += pageSize">
      Load more timeline entries
    </button>
  </section>
</template>

<style scoped src="./digital-page.css"></style>
