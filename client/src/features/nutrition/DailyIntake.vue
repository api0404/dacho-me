<script setup lang="ts">
import {
  completenessLabel,
  isCompleted,
  kcal,
  macroLabels,
  type Goals,
  type Summary,
} from "./types";

defineProps<{ summary?: Summary; goals?: Goals }>();
</script>

<template>
  <div class="daily-intake">
    <div class="intake-total">
      <div class="intake-energy">
        <p class="intake-calories">
          <strong>{{ kcal(summary?.totals.kcal) }}</strong>
          <span>{{ goals ? "/ " + kcal(goals.kcal) + " kcal" : "kcal" }}</span>
        </p>
        <p
          v-if="goals && summary?.totals.kcal != null"
          class="intake-remaining"
        >
          <strong>{{
            kcal(Math.abs(goals.kcal - summary.totals.kcal))
          }}</strong>
          <span
            >kcal
            {{
              summary.totals.kcal > goals.kcal ? "over target" : "remaining"
            }}</span
          >
        </p>
      </div>
      <progress
        v-if="goals && goals.kcal > 0 && summary?.totals.kcal != null"
        :value="Math.min(summary.totals.kcal, goals.kcal)"
        :max="goals.kcal"
        aria-label="Calories against daily target"
      ></progress>
    </div>
    <dl class="intake-macros">
      <div v-for="(label, key) in macroLabels" :key="key">
        <dt>{{ label }}</dt>
        <dd>
          {{ kcal(summary?.totals[key])
          }}<small>{{ goals ? " / " + kcal(goals[key]) + " g" : " g" }}</small>
        </dd>
        <progress
          v-if="goals && goals[key] > 0 && summary?.totals[key] != null"
          :value="Math.min(summary.totals[key]!, goals[key])"
          :max="goals[key]"
          :aria-label="label + ' against target'"
        ></progress>
      </div>
    </dl>
    <p
      v-if="summary && (!summary.count || !isCompleted(summary))"
      class="intake-status"
    >
      {{ completenessLabel(summary) }}
    </p>
  </div>
</template>

<style scoped>
.daily-intake {
  min-width: 0;
}
.intake-energy {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.intake-calories {
  margin: 8px 0 10px;
  color: var(--muted);
}
.intake-calories strong {
  color: var(--text);
  font-size: var(--home-hero-size, clamp(1.45rem, 5vw, 2rem));
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.intake-calories span {
  display: inline-block;
  margin-inline-start: 0.25em;
  font-size: 0.85rem;
  white-space: nowrap;
}
.intake-remaining {
  margin: 0;
  text-align: end;
  color: var(--muted);
  font-size: 0.75rem;
}
.intake-remaining strong,
.intake-remaining span {
  display: block;
}
.intake-remaining span {
  white-space: nowrap;
}
.intake-remaining strong {
  font-size: 1rem;
  font-weight: 550;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.daily-intake progress {
  display: block;
  width: 100%;
  height: 6px;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
  appearance: none;
  background: var(--line);
  accent-color: var(--accent);
}
.daily-intake progress::-webkit-progress-bar {
  background: var(--line);
}
.daily-intake progress::-webkit-progress-value {
  background: var(--accent);
}
.daily-intake progress::-moz-progress-bar {
  background: var(--accent);
}
.intake-macros {
  display: flex;
  justify-content: space-between;
  margin: var(--intake-macro-margin, 10px 0);
  gap: var(--home-space-sm, 8px);
}
.intake-macros > div {
  min-width: 0;
}
.intake-macros dt,
.intake-status {
  color: var(--muted);
  font-size: 0.85rem;
}
.intake-macros dd {
  margin: 2px 0 0;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.intake-macros small {
  font-weight: 400;
  font-size: 0.7rem;
  color: var(--muted);
}
.intake-macros progress {
  height: 3px;
  margin-top: 5px;
}
.intake-status {
  margin: 8px 0 0;
  line-height: 1.5;
}
@container (max-width: 220px) {
  .intake-energy {
    flex-wrap: wrap;
    gap: 0 8px;
    margin-bottom: 8px;
  }
  .intake-calories {
    margin-bottom: 4px;
  }
  .intake-remaining {
    text-align: start;
  }
  .intake-macros {
    gap: 4px;
  }
  .intake-macros small {
    display: block;
  }
}
@container (max-width: 155px) {
  .intake-macros {
    display: grid;
    gap: 6px;
  }
  .intake-macros > div {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: baseline;
    gap: 0 4px;
  }
  .intake-macros dd {
    text-align: end;
  }
  .intake-macros progress {
    grid-column: 1 / -1;
    margin: 3px 0 0;
  }
}
@media (max-width: 739px),
  (max-width: 1100px) and (hover: none) and (pointer: coarse) {
  .intake-calories strong {
    font-size: var(--home-hero-size, 1.8rem);
    line-height: 1.15;
  }
  .intake-macros {
    margin-block: 8px;
  }
  .intake-macros dt,
  .intake-status {
    font-size: 0.8rem;
  }
  .intake-macros dd {
    font-size: 0.95rem;
  }
  .intake-status {
    margin-top: 6px;
    line-height: 1.4;
  }
}
</style>
