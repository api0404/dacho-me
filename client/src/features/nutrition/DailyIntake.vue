<script setup lang="ts">
import type { DailyIntakeView } from "./daily-intake";
/** The day at a glance: what is left, how far along, and the macros. */
defineProps<{ view: DailyIntakeView }>();
</script>
<template>
  <div class="daily-intake">
    <p class="daily-intake-left">
      <strong>{{ view.value }}</strong><span v-if="view.value !== '—'">{{
        view.unit
      }}</span>
    </p>
    <div v-if="view.context" class="daily-intake-total">
      <span>{{ view.context }}</span><span
        v-if="view.delta"
        class="daily-intake-share"
        >{{ view.delta }}</span
      >
      <progress
        v-if="view.progress != null"
        :value="view.progress"
        max="1"
        aria-label="Energy target progress"
      />
    </div>
    <dl class="daily-intake-macros">
      <div v-for="row in view.rows" :key="row.label">
        <dt>{{ row.label }}</dt>
        <dd>
          <strong>{{ row.amount }}</strong>{{
            row.secondary ? " " + row.secondary : ""
          }}
        </dd>
        <progress
          v-if="row.fraction != null"
          :value="row.fraction"
          max="1"
          :aria-label="row.label + ' progress'"
        />
      </div>
    </dl>
  </div>
</template>
<style scoped>
.daily-intake {
  container-type: inline-size;
  min-width: 0;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.daily-intake-left {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 0.35rem;
  margin: 0 0 8px;
  line-height: 1.1;
}
.daily-intake-left > strong {
  color: var(--text);
  font-size: 2.5rem;
  font-weight: 600;
  letter-spacing: -0.035em;
}
.daily-intake-left > span {
  color: var(--muted);
  font-size: 0.86rem;
  font-weight: 450;
}
.daily-intake-total {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 7px 12px;
  font-size: 0.88rem;
}
.daily-intake-macros {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  margin: 18px 0 0;
}
.daily-intake-macros > div {
  min-width: 0;
}
.daily-intake :is(dt, dd) {
  color: var(--muted);
  font-size: 0.82rem;
  line-height: 1.35;
}
.daily-intake dd {
  margin: 0 0 6px;
}
.daily-intake dd strong {
  color: var(--text);
  font-size: 1.15rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.daily-intake progress {
  display: block;
  appearance: none;
  width: 100%;
  min-width: 0;
  height: 5px;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
  background: var(--line);
  accent-color: var(--accent);
}
.daily-intake-total > progress {
  grid-column: 1 / -1;
  height: 7px;
}
.daily-intake progress::-webkit-progress-bar {
  background: var(--line);
}
.daily-intake progress::-webkit-progress-value {
  border-radius: 4px;
  background: var(--accent);
}
.daily-intake progress::-moz-progress-bar {
  border-radius: 4px;
  background: var(--accent);
}
@media (max-width: 739px),
  (max-width: 1100px) and (hover: none) and (pointer: coarse) {
  .daily-intake :is(dt, dd) {
    font-size: 0.8rem;
  }
}
@container (max-width: 300px) {
  .daily-intake-share {
    display: none;
  }
  .daily-intake-macros {
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }
  .daily-intake-macros > div {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    gap: 4px 6px;
  }
  .daily-intake dd {
    margin: 0;
    text-align: end;
  }
  .daily-intake dd strong {
    font-size: 0.92rem;
  }
  .daily-intake-macros progress {
    grid-column: 1 / -1;
  }
}
@container (max-width: 240px) {
  .daily-intake-left > strong {
    font-size: 2.1rem;
  }
}
@container (max-width: 155px) {
  .daily-intake-left > strong {
    font-size: 1.65rem;
  }
}
/* Side by side, the label would break in the middle of the word. */
@container (max-width: 130px) {
  .daily-intake-macros > div {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
  .daily-intake dd {
    margin-bottom: 4px;
    text-align: start;
  }
}
</style>
