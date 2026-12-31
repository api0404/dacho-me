<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import { contextualBack, locationUrl, navigate } from "../../shared/navigation";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import NutrientDetail from "./NutrientDetail.vue";
import {
  amountWithUnit,
  covered,
  goalOf,
  listBar,
  needsAttention,
  nutrientAmount,
  nutrientHref,
  nutrientInHash,
  percentOfGoal,
  statusLabels,
  personalDetailsHref,
  targetSettingsHref,
  type Nutrient,
  type NutrientView,
} from "./nutrients";

const periods = [7, 30, 90] as const;
const period = useViewPreference<number>(
  "nutrition:nutrients-range",
  30,
  periods,
);
const view = ref<NutrientView>();
const loading = ref(true);
const error = ref("");
const showAll = ref(false);
let version = 0;

const active = () => location.pathname.replace(/\/$/, "") === "/nutrition";
async function load(quiet = false) {
  const current = ++version,
    fresh = refresh.freshness.capture();
  if (!quiet) loading.value = true;
  error.value = "";
  try {
    const result = await apiJson<NutrientView>(
      "/nutrition/nutrients?days=" + period.value,
    );
    if (current !== version) return;
    view.value = result;
    refresh.freshness.markFresh(fresh);
  } catch (cause) {
    if (current === version)
      error.value = errorMessage(cause, "Could not load nutrients.");
  } finally {
    if (current === version) loading.value = false;
  }
}
const refresh = useRecordRefresh({
  domains: ["nutrition"],
  isActive: active,
  canRefresh: () => !loading.value,
  load: () => load(true),
});
onMounted(() => load());
watch(period, () => load());

const wideQuery = window.matchMedia("(min-width: 1000px)");
const wide = ref(wideQuery.matches);
const resized = () => (wide.value = wideQuery.matches);
onMounted(() => wideQuery.addEventListener("change", resized));
onUnmounted(() => wideQuery.removeEventListener("change", resized));

// Another page may use its own hash while this one is kept in the background.
const linked = ref<string>();
watch(
  locationUrl,
  (url) => {
    if (url.pathname.replace(/\/$/, "") === "/nutrition")
      linked.value = nutrientInHash(url.hash);
  },
  { immediate: true },
);
const attention = computed(() => needsAttention(view.value?.nutrients ?? []));
const reached = computed(() => covered(view.value?.nutrients ?? []));
const shownCovered = computed(() =>
  showAll.value ? reached.value : reached.value.slice(0, 5),
);
const byId = computed(
  () => new Map(view.value?.nutrients.map((item) => [item.id, item])),
);
const selected = computed(() =>
  linked.value
    ? byId.value.get(linked.value)
    : wide.value
      ? (byId.value.get("VITD") ?? view.value?.nutrients[0])
      : undefined,
);
const showList = computed(() => wide.value || !selected.value);

function open(item: Nutrient) {
  if (selected.value?.id === item.id) return;
  // Side by side, choosing a row changes only the panel next to it.
  navigate(
    nutrientHref(item.id),
    wide.value ? { replace: true, keepScroll: true } : {},
  );
}
const back = () => contextualBack("/nutrition#nutrients");
const detail = ref<InstanceType<typeof NutrientDetail>>();
watch(selected, async (item, before) => {
  if (!item || wide.value || item.id === before?.id) return;
  await nextTick();
  detail.value?.focus();
});
const goalText = (item: Nutrient) => {
  if (item.status === "near")
    return `limit ${nutrientAmount(item.limit)} ${item.unit}`;
  return `${item.guideline !== null ? "guideline" : "target"} ${nutrientAmount(goalOf(item))} ${item.unit}`;
};
const missingGroup = computed(() => {
  const profile = view.value?.profile;
  return profile?.birthDate && profile.sex
    ? `${profile.sourceName} has no group for this age yet, so the amounts are shown without a rating.`
    : "Add your date of birth and sex to compare the amounts with targets.";
});
const days = (count: number) =>
  count + (count === 1 ? " complete day" : " complete days");
</script>

<template>
  <div class="nutrients">
    <PageToolbar v-if="showList" class="nutrients-toolbar">
      <template #title>
        <h2>
          {{
            view?.profile.group && view.nutrients.length
              ? `${view.covered} of ${view.rated} covered`
              : "Nutrients"
          }}
        </h2>
        <p v-if="view?.completeDays" class="nutrients-sub">
          Average of {{ days(view.completeDays) }}
        </p>
      </template>
      <div class="app-segmented" role="group" aria-label="Period">
        <button
          v-for="value in periods"
          :key="value"
          type="button"
          :aria-pressed="period === value"
          :aria-label="'Last ' + value + ' days'"
          @click="period = value"
        >
          {{ value }} d
        </button>
      </div>
    </PageToolbar>
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button type="button" @click="load()">Retry</button></InlineNotice
    >
    <LoadingSkeleton
      v-if="loading && !view"
      label="Loading nutrients…"
      layout="cards"
      :count="5"
    />
    <section
      v-else-if="view && !view.nutrients.length"
      class="dashboard-panel dashboard-inset nutrients-empty"
    >
      <template v-if="!view.referenceRelease">
        <h2>No nutrient data yet</h2>
        <p>
          The food reference with vitamins and minerals is not set up on this
          server. Calories and macros are not affected.
        </p>
      </template>
      <template v-else-if="!view.completeDays">
        <h2>No complete days in this period</h2>
        <p>
          {{
            view.loggedDays
              ? "The logged days are marked as incomplete. You can include them in History."
              : "Averages start with the first full day you log. Today counts from tomorrow."
          }}
        </p>
      </template>
      <template v-else>
        <h2>Your foods are not linked yet</h2>
        <p>
          A connected assistant can link your foods to the food reference once.
          After that their vitamins and minerals appear here, including days you
          logged before.
          <a href="/more?settings=mcp">Connect an assistant</a>
        </p>
      </template>
    </section>
    <div
      v-if="view?.nutrients.length"
      class="nutrients-columns"
      :class="{ 'nutrients-wide': wide }"
      :aria-busy="loading"
    >
      <div v-if="showList" class="nutrients-list">
        <InlineNotice v-if="!view.profile.group" class="nutrients-setup"
          >{{ missingGroup }}
          <a :href="personalDetailsHref">{{
            view.profile.birthDate && view.profile.sex
              ? "Personal details"
              : "Add personal details"
          }}</a></InlineNotice
        >
        <section
          v-if="attention.length"
          class="dashboard-panel"
          aria-labelledby="attention-heading"
        >
          <header class="dashboard-panel-header">
            <div class="dashboard-heading">
              <h2 id="attention-heading">Worth a look</h2>
              <a :href="targetSettingsHref"
                >{{ view.profile.sourceName }} targets ›</a
              >
            </div>
          </header>
          <ul>
            <li v-for="item in attention" :key="item.id">
              <button
                type="button"
                class="nutrient-row"
                :aria-current="wide && selected?.id === item.id"
                @click="open(item)"
              >
                <span class="nutrient-row-line"
                  ><strong>{{ item.name }}</strong
                  ><span class="nutrient-warm">{{
                    statusLabels[item.status!]
                  }}</span></span
                >
                <span class="nutrient-bar nutrient-warm" aria-hidden="true"
                  ><i :style="{ width: listBar(item)!.fill + '%' }"></i
                  ><b :style="{ left: listBar(item)!.mark + '%' }"></b
                ></span>
                <span class="nutrient-row-line nutrient-small"
                  ><span>{{ amountWithUnit(item) }} a day</span
                  ><span>{{ goalText(item) }}</span></span
                >
                <span v-if="item.text" class="nutrient-small">{{
                  item.text
                }}</span>
              </button>
            </li>
          </ul>
        </section>
        <section
          v-if="reached.length"
          class="dashboard-panel"
          aria-labelledby="covered-heading"
        >
          <header class="dashboard-panel-header">
            <div class="dashboard-heading">
              <h2 id="covered-heading">Covered</h2>
              <a v-if="!attention.length" :href="targetSettingsHref"
                >{{ view.profile.sourceName }} targets ›</a
              ><span v-else>closest to target first</span>
            </div>
          </header>
          <ul id="covered-nutrients">
            <li v-for="item in shownCovered" :key="item.id">
              <button
                type="button"
                class="nutrient-row nutrient-row-short"
                :aria-current="wide && selected?.id === item.id"
                @click="open(item)"
              >
                <span
                  ><strong>{{ item.name }}</strong
                  ><small>{{ amountWithUnit(item) }}</small></span
                >
                <span class="nutrient-bar" aria-hidden="true"
                  ><i :style="{ width: listBar(item)!.fill + '%' }"></i
                  ><b :style="{ left: listBar(item)!.mark + '%' }"></b
                ></span>
                <span class="nutrient-percent"
                  >{{ percentOfGoal(item) }}%<span class="visually-hidden">
                    of the
                    {{ item.guideline !== null ? "guideline" : "target" }}</span
                  ></span
                >
              </button>
            </li>
          </ul>
          <button
            v-if="reached.length > 5"
            type="button"
            class="nutrients-more"
            :aria-expanded="showAll"
            aria-controls="covered-nutrients"
            @click="showAll = !showAll"
          >
            {{ showAll ? "Show fewer" : `Show all ${reached.length}` }}
          </button>
        </section>
        <section
          v-if="!view.profile.group"
          class="dashboard-panel"
          aria-labelledby="amounts-heading"
        >
          <header class="dashboard-panel-header">
            <div class="dashboard-heading">
              <h2 id="amounts-heading">Amounts a day</h2>
            </div>
          </header>
          <ul>
            <li v-for="item in view.nutrients" :key="item.id">
              <button
                type="button"
                class="nutrient-row"
                :aria-current="wide && selected?.id === item.id"
                @click="open(item)"
              >
                <span class="nutrient-row-line"
                  ><strong>{{ item.name }}</strong
                  ><span>{{ amountWithUnit(item) }}</span></span
                >
              </button>
            </li>
          </ul>
        </section>
        <section class="dashboard-panel" aria-labelledby="unrated-heading">
          <header class="dashboard-panel-header">
            <div class="dashboard-heading">
              <h2 id="unrated-heading">Not rated</h2>
            </div>
          </header>
          <ul>
            <li v-for="item in view.unrated" :key="item.name">
              <button
                v-if="item.id && byId.get(item.id)"
                type="button"
                class="nutrient-row"
                :aria-current="wide && selected?.id === item.id"
                @click="open(byId.get(item.id)!)"
              >
                <span class="nutrient-row-line"
                  ><strong>{{ item.name }}</strong
                  ><span>{{ amountWithUnit(byId.get(item.id)!) }}</span></span
                >
                <span class="nutrient-small">{{ item.reason }}</span>
              </button>
              <div v-else class="nutrient-row">
                <strong>{{ item.name }}</strong>
                <span class="nutrient-small">{{ item.reason }}</span>
              </div>
            </li>
          </ul>
        </section>
        <p class="nutrients-footnote">
          ≥ means at least: some foods have no value for that nutrient. Amounts
          are estimates from food, not a blood test. Food values: BLS
          {{ view.referenceRelease }}.
        </p>
      </div>
      <NutrientDetail
        v-if="selected"
        ref="detail"
        :key="selected.id"
        class="nutrients-detail"
        :item="selected"
        :view="view"
        :standalone="!wide"
        @back="back"
      />
    </div>
  </div>
</template>

<style scoped>
.nutrients-toolbar .nutrients-sub {
  margin: 2px 0 0;
  color: var(--muted);
  font-size: 0.82rem;
  line-height: 1.35;
}
.nutrients .app-segmented button {
  min-width: 48px;
  min-height: 44px;
  padding: 4px 8px;
  font-size: 0.86rem;
}
.nutrients-list {
  display: grid;
  align-content: start;
  gap: var(--dashboard-gap);
  min-width: 0;
}
.nutrients-wide {
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
  align-items: start;
  gap: 32px clamp(24px, 3vw, 48px);
}
.nutrients-wide .nutrients-detail {
  /* Below the sticky tabs and toolbar, next to whichever row was chosen. */
  --detail-top: calc(var(--page-toolbar-top, 0px) + 82px);
  position: sticky;
  top: var(--detail-top);
  max-height: calc(100dvh - var(--detail-top) - 12px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--control) transparent;
}
.nutrients-setup {
  margin: 0;
}
.nutrients ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.nutrients li {
  border-top: 1px solid var(--line);
}
.nutrients .nutrient-row {
  display: grid;
  align-content: center;
  gap: 7px;
  width: 100%;
  min-height: 52px;
  padding: 11px var(--dashboard-panel-padding);
  border: 0;
  border-radius: 0;
  text-align: start;
  overflow-wrap: anywhere;
}
.nutrients .nutrient-row:focus-visible {
  outline-offset: -2px;
}
.nutrients .nutrient-row[aria-current="true"] {
  background: var(--accent-surface);
}
.nutrient-row strong {
  font-weight: 550;
}
.nutrient-row-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 12px;
  font-variant-numeric: tabular-nums;
}
.nutrient-small,
.nutrient-row small {
  color: var(--muted);
  font-size: 0.82rem;
  line-height: 1.4;
}
.nutrient-row > div.nutrient-row,
.nutrient-row > .nutrient-small {
  display: flex;
}
.nutrient-warm {
  color: var(--warning);
  font-size: 0.86rem;
}
.nutrients .nutrient-row-short {
  grid-template-columns: minmax(0, 1fr) 96px 3.4rem;
  align-items: center;
  gap: 12px;
}
.nutrient-row-short small {
  display: block;
  font-variant-numeric: tabular-nums;
}
.nutrient-percent {
  text-align: end;
  font-size: 0.86rem;
  font-variant-numeric: tabular-nums;
}
.nutrient-bar {
  position: relative;
  display: block;
  height: 6px;
  border-radius: 3px;
  background: var(--line);
}
.nutrient-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
}
.nutrient-bar.nutrient-warm i {
  background: var(--warning);
}
.nutrient-bar b {
  position: absolute;
  inset-block: -3px;
  width: 2px;
  background: var(--text);
  transform: translateX(-50%);
  box-shadow: 0 0 0 1px var(--panel);
}
.nutrients .nutrients-more {
  width: 100%;
  min-height: 44px;
  border: 0;
  border-top: 1px solid var(--line);
  border-radius: 0;
  color: var(--accent);
}
.nutrients .nutrients-more:focus-visible {
  outline-offset: -2px;
}
.nutrients .nutrients-footnote {
  margin: 0;
  font-size: 0.8rem;
  line-height: 1.45;
}
.nutrients-empty > :is(h2, p) {
  margin: 0;
}
.nutrients-empty > p {
  margin-top: 6px;
  max-width: 60ch;
}
@media (max-width: 380px) {
  .nutrients .nutrient-row-short {
    grid-template-columns: minmax(0, 1fr) 64px 3.2rem;
    gap: 8px;
  }
}
</style>
