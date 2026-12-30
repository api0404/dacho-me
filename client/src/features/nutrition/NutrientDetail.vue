<script setup lang="ts">
import { computed, ref } from "vue";
import { formatDayMonth } from "../../shared/format";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import {
  amountText,
  detailBar,
  goalOf,
  groupLabel,
  nutrientAmount,
  planResult,
  plannedNutrients,
  statusLabels,
  weekChart,
  type Nutrient,
  type NutrientView,
} from "./nutrients";

const props = defineProps<{
  item: Nutrient;
  view: NutrientView;
  /** On a phone the detail replaces the list and needs a way back. */
  standalone: boolean;
}>();
defineEmits<{ back: [] }>();

const heading = ref<HTMLElement>();
defineExpose({ focus: () => heading.value?.focus({ preventScroll: true }) });

const bar = computed(() => detailBar(props.item));
const weeks = computed(() => weekChart(props.item));
const goalName = computed(() =>
  props.item.guideline !== null ? "Guideline" : "Target",
);
const warm = computed(() => !!props.item.status && props.item.status !== "ok");
const withUnit = (value: number | null) =>
  `${nutrientAmount(value)} ${props.item.unit}`;

const planItems = computed(() =>
  plannedNutrients.includes(props.item.id) && props.view.portions.length
    ? props.view.nutrients
        .filter(
          (item) => plannedNutrients.includes(item.id) && item.amount !== null,
        )
        .sort(
          (a, b) =>
            Number(b.id === props.item.id) - Number(a.id === props.item.id),
        )
    : [],
);
// A preview only. It starts with one salmon meal and is never stored.
const counts = ref<Record<string, number>>({
  [props.view.portions[0]?.code ?? ""]: 1,
});
const count = (code: string) => counts.value[code] ?? 0;
function step(code: string, change: number) {
  counts.value[code] = Math.min(14, Math.max(0, count(code) + change));
}
const plans = computed(() =>
  planItems.value.map((item) => ({
    item,
    ...planResult(item, props.view.portions, counts.value),
  })),
);
const share = (percent: number | null) =>
  percent === null
    ? "—"
    : percent > 0 && percent < 1
      ? "<1%"
      : Math.round(percent) + "%";
const profileText = computed(() => {
  const { sourceName, sex, group } = props.view.profile;
  return group ? `${sourceName}, ${sex}, ${groupLabel(group)}` : "";
});
</script>

<template>
  <article class="nutrient-detail" aria-labelledby="nutrient-heading">
    <button
      v-if="standalone"
      type="button"
      class="nutrient-back"
      @click="$emit('back')"
    >
      <AppIcon name="back" :size="18" /> Nutrients
    </button>
    <header>
      <div class="nutrient-title">
        <h2 id="nutrient-heading" ref="heading" tabindex="-1">
          {{ item.name }}
        </h2>
        <span
          v-if="item.status"
          class="nutrient-status"
          :class="warm ? 'warm' : 'ok'"
          >{{ statusLabels[item.status] }}</span
        >
      </div>
      <p class="nutrient-number">
        <template v-if="item.amount !== null"
          ><strong>{{ amountText(item) }}</strong
          ><span>{{ item.unit }} a day</span></template
        ><span v-else>No value in your food yet</span>
      </p>
      <div v-if="bar" class="nutrient-scale">
        <div class="nutrient-track" :class="{ warm }" aria-hidden="true">
          <i :style="{ width: bar.fill + '%' }"></i>
          <b v-if="bar.goal !== null" :style="{ left: bar.goal + '%' }"></b>
          <b v-if="bar.limit !== null" :style="{ left: bar.limit + '%' }"></b>
        </div>
        <p>
          <span v-if="bar.goal !== null"
            >{{ goalName }} {{ withUnit(goalOf(item)) }}</span
          ><span v-if="bar.limit !== null"
            >Limit {{ withUnit(item.limit) }}</span
          >
        </p>
      </div>
      <p class="nutrient-why">{{ [item.text, item.fact].join(" ").trim() }}</p>
    </header>

    <section
      v-if="plans.length"
      class="dashboard-panel dashboard-inset"
      aria-labelledby="plan-heading"
    >
      <h2 id="plan-heading">What would change it?</h2>
      <p class="nutrient-hint">Extra portions per week</p>
      <ul class="plan-foods">
        <li v-for="portion in view.portions" :key="portion.code">
          <span
            >{{ portion.name }}<small>{{ portion.label }}</small></span
          >
          <span class="plan-stepper" role="group" :aria-label="portion.name">
            <button
              type="button"
              :aria-label="'One less portion of ' + portion.name"
              :disabled="count(portion.code) === 0"
              @click="step(portion.code, -1)"
            >
              −
            </button>
            <output>{{ count(portion.code) }}</output>
            <button
              type="button"
              :aria-label="'One more portion of ' + portion.name"
              :disabled="count(portion.code) === 14"
              @click="step(portion.code, 1)"
            >
              +
            </button>
          </span>
        </li>
      </ul>
      <div class="plan-results" aria-live="polite">
        <div v-for="plan in plans" :key="plan.item.id">
          <p>
            <span>{{ plan.item.name }}</span><span
              ><strong>{{ nutrientAmount(plan.total) }}</strong>
              <template v-if="plan.goal !== null">
                of {{ nutrientAmount(plan.goal) }}</template
              >
              {{ plan.item.unit }}</span
            >
          </p>
          <div class="nutrient-track plan-track" aria-hidden="true">
            <i class="plan-base" :style="{ width: plan.baseWidth + '%' }"></i
            ><i :style="{ width: plan.extraWidth + '%' }"></i
            ><b
              v-if="plan.mark !== null"
              :style="{ left: plan.mark + '%' }"
            ></b>
          </div>
        </div>
      </div>
      <p class="nutrient-hint">A preview. Nothing is saved or logged.</p>
    </section>

    <section
      class="dashboard-panel dashboard-inset"
      aria-labelledby="weeks-heading"
    >
      <h2 id="weeks-heading">Week by week</h2>
      <div class="week-chart">
        <span
          v-if="weeks.linePosition !== null"
          class="week-line"
          :style="{ '--at': weeks.linePosition / 100 }"
          aria-hidden="true"
        ></span>
        <ul>
          <li v-for="week in weeks.bars" :key="week.start">
            <span class="week-value">{{
              week.amount === null ? "—" : nutrientAmount(week.amount)
            }}</span>
            <span class="week-column" aria-hidden="true"
              ><i
                v-if="week.height !== null"
                :class="{ warm }"
                :style="{ height: week.height + '%' }"
              ></i
            ></span>
            <span class="week-label"
              ><span class="visually-hidden">Week from </span
              >{{ formatDayMonth(week.start) }}</span
            >
          </li>
        </ul>
      </div>
      <p class="nutrient-hint">
        <template v-if="weeks.line !== null"
          >Dashed: {{ weeks.kind }} {{ withUnit(weeks.line) }}.
        </template>
        Average of the complete days in seven days, from the date shown.
      </p>
    </section>

    <section
      v-if="item.sources.length"
      class="dashboard-panel dashboard-inset"
      aria-labelledby="sources-heading"
    >
      <div class="dashboard-heading">
        <h2 id="sources-heading">Where it comes from</h2>
        <span>Last {{ view.period }} days</span>
      </div>
      <ul class="nutrient-sources">
        <li v-for="source in item.sources" :key="source.foodId">
          <span>{{ source.name }}</span><span>{{ share(source.percent) }}</span>
          <div class="nutrient-track" aria-hidden="true">
            <i :style="{ width: (source.percent ?? 0) + '%' }"></i>
          </div>
        </li>
        <li v-if="item.otherPercent !== null">
          <span>Everything else</span
          ><span>{{ share(item.otherPercent) }}</span>
        </li>
      </ul>
    </section>

    <section
      class="dashboard-panel dashboard-inset"
      aria-labelledby="behind-heading"
    >
      <h2 id="behind-heading">Behind the number</h2>
      <dl>
        <div>
          <dt>Data</dt>
          <dd>
            {{
              item.coveragePercent === null
                ? "No calories to compare with"
                : `${Math.round(item.coveragePercent)}% of your calories have a value for this`
            }}
          </dd>
        </div>
        <div v-if="goalOf(item) !== null">
          <dt>{{ goalName }}</dt>
          <dd>
            {{ withUnit(goalOf(item)) }} · {{ profileText }}.
            {{ item.note }}
            <a v-if="item.url" :href="item.url" target="_blank" rel="noreferrer"
              >Source</a
            >
          </dd>
        </div>
        <div v-if="item.limit !== null">
          <dt>Upper limit</dt>
          <dd>
            {{ withUnit(item.limit) }} · {{ item.limitSource }}, for long-term
            intake. {{ item.limitNote }}
            <a
              v-if="item.limitUrl"
              :href="item.limitUrl"
              target="_blank"
              rel="noreferrer"
              >Source</a
            >
          </dd>
        </div>
        <div>
          <dt>Not counted</dt>
          <dd>
            {{
              item.id === "VITD"
                ? "Sunlight, and supplements you have not logged"
                : "Supplements you have not logged"
            }}
          </dd>
        </div>
      </dl>
    </section>
  </article>
</template>

<style scoped>
.nutrient-detail {
  display: grid;
  gap: var(--dashboard-gap);
  min-width: 0;
}
.nutrient-detail :is(h2, p) {
  margin: 0;
}
.nutrient-detail .nutrient-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding-inline: 0 12px;
  border: 0;
  color: var(--accent);
}
.nutrient-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 12px;
}
.nutrient-detail .nutrient-title h2 {
  font-size: 1.2rem;
}
.nutrient-title h2:focus {
  outline: none;
}
.nutrient-status.warm {
  color: var(--warning);
}
.nutrient-status.ok {
  color: var(--success);
}
.nutrient-detail .nutrient-number {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
  margin-block: 6px 12px;
  line-height: 1.1;
}
.nutrient-number strong {
  color: var(--text);
  font-size: 3rem;
  font-weight: 600;
  letter-spacing: -0.035em;
  font-variant-numeric: tabular-nums;
}
.nutrient-track {
  position: relative;
  display: flex;
  height: 8px;
  border-radius: 4px;
  background: var(--line);
}
.nutrient-track i {
  height: 100%;
  border-radius: 4px;
  background: var(--accent);
}
.nutrient-track.warm i,
.nutrient-track .plan-base,
.week-column i.warm {
  background: var(--warning);
}
.nutrient-track b {
  position: absolute;
  inset-block: -4px;
  width: 2px;
  background: var(--text);
  transform: translateX(-50%);
  box-shadow: 0 0 0 1px var(--bg);
}
.nutrient-scale p {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 12px;
  margin-top: 8px;
  font-size: 0.84rem;
}
.nutrient-detail .nutrient-why {
  margin-top: 12px;
  max-width: 65ch;
}
.nutrient-detail .nutrient-hint {
  margin-top: 8px;
  font-size: 0.82rem;
  line-height: 1.4;
}
.nutrient-detail ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.plan-foods li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 6px;
}
.plan-foods small {
  display: block;
  color: var(--muted);
  font-size: 0.8rem;
}
.plan-stepper {
  display: flex;
  align-items: center;
}
.nutrient-detail .plan-stepper button {
  width: 44px;
  min-height: 44px;
  padding: 0;
  font-size: 1.15rem;
}
.plan-stepper output {
  min-width: 2.5rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.plan-results {
  display: grid;
  gap: 14px;
  margin-top: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.plan-results p {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 12px;
  margin-bottom: 8px;
  font-variant-numeric: tabular-nums;
}
.plan-results strong {
  color: var(--text);
}
.plan-track i:first-child:not(:last-of-type) {
  border-start-end-radius: 0;
  border-end-end-radius: 0;
}
.plan-track i + i {
  border-start-start-radius: 0;
  border-end-start-radius: 0;
}
.week-chart {
  --column: 110px;
  position: relative;
  margin-top: 12px;
}
.week-chart ul {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: clamp(8px, 3vw, 20px);
}
.week-chart li {
  display: grid;
  grid-template-rows: 1.4rem var(--column) auto;
  gap: 4px;
  min-width: 0;
  text-align: center;
  font-size: 0.78rem;
  line-height: 1.4rem;
  font-variant-numeric: tabular-nums;
}
.week-column {
  display: flex;
  align-items: flex-end;
  border-bottom: 1px solid var(--control);
}
.week-column i {
  width: 100%;
  min-height: 2px;
  border-radius: 4px 4px 0 0;
  background: var(--accent);
}
.week-label {
  color: var(--muted);
}
.week-line {
  position: absolute;
  z-index: 1;
  inset-inline: 0;
  top: calc(1.4rem + 4px + var(--column) * (1 - var(--at)));
  border-top: 1.5px dashed var(--text);
}
.nutrient-sources li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 5px 12px;
  padding-block: 7px;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.nutrient-sources .nutrient-track {
  grid-column: 1 / -1;
  height: 5px;
}
.nutrient-detail dl {
  display: grid;
  gap: 10px;
  margin: 8px 0 0;
}
.nutrient-detail dl > div {
  display: grid;
  grid-template-columns: 6.5rem minmax(0, 1fr);
  gap: 2px 12px;
}
.nutrient-detail dt {
  color: var(--muted);
}
.nutrient-detail dd {
  margin: 0;
}
@media (max-width: 360px) {
  .nutrient-detail dl > div {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
