<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { compactDuration } from "./report-format";
import type { Span } from "./types";

defineProps<{
  spans: Span[];
  historyHref: string;
  deviceName: (id: string) => string;
  clock: (value: number) => string;
}>();
const emit = defineEmits<{ categorize: [span: Span] }>();
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
  >
    <div class="tracker-entry">
      <h2>Recent activity</h2>
      <a :href="historyHref">History</a>
    </div>
    <ul v-if="spans.length" class="tracker-list">
      <li v-for="(span, i) in spans" :key="i" class="tracker-entry">
        <div class="tracker-spotted">
          <AppIcon name="digitalActivity" :size="19" />
          <div>
            <button
              v-if="span.domain || span.app"
              type="button"
              class="digital-category-trigger"
              :aria-label="'Categorize ' + (span.domain || span.app)"
              aria-haspopup="dialog"
              @click="emit('categorize', span)"
            >
              <strong>{{ span.domain || span.app }}</strong></button
            ><strong v-else>Activity</strong
            ><small
              >{{ deviceName(span.device) }} · {{ clock(span.start) }} –
              {{ clock(span.end)
              }}<template v-if="span.inferred"> · Inferred</template></small
            >
          </div>
        </div>
        <small>{{ compactDuration(span.end - span.start) }}</small>
      </li>
    </ul>
    <p v-else class="muted">No recent active intervals.</p>
  </section>
</template>

<style scoped src="./digital-page.css"></style>
