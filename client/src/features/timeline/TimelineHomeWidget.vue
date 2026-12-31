<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, ref, watch } from "vue";
import WidgetCard from "../home/WidgetCard.vue";
import WidgetState from "../home/WidgetState.vue";
import WidgetRecordList from "../home/WidgetRecordList.vue";
import { apiJson } from "../../shared/api";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { appUser } from "../../shared/mobile/access";
import { labels, type Report } from "./model";
const props = defineProps<{ day: string }>();
const report = ref<Report>(),
  error = ref(""),
  loading = ref(false);
let serial = 0;
async function load() {
  const token = ++serial,
    owner = appUser.value?.id,
    day = props.day;
  if (!owner) {
    report.value = undefined;
    return;
  }
  loading.value = true;
  error.value = "";
  const revision = refresh.freshness.capture();
  try {
    const result = await apiJson<Report>(
      "/timeline?from=" + day + "&to=" + day,
      { cache: "no-store" },
    );
    if (token === serial && owner === appUser.value?.id) {
      report.value = result;
      refresh.freshness.markFresh(revision);
    }
  } catch (e) {
    if (token === serial) {
      report.value = undefined;
      error.value = errorMessage(e, "Could not load timeline.");
    }
  } finally {
    if (token === serial) loading.value = false;
  }
}
const refresh = useRecordRefresh({
  domains: [
    "nutrition",
    "weight",
    "training",
    "activity",
    "journal",
    "places",
    "digital-activity",
  ],
  isActive: () => location.pathname === "/home",
  load,
  maxAge: 45_000,
});
watch(
  [() => props.day, () => appUser.value?.id],
  () => {
    report.value = undefined;
    void load();
  },
  { immediate: true },
);
const rows = computed(() =>
  [...(report.value?.days[0]?.events ?? [])]
    .filter((e) => e.time.kind !== "date" && e.evidence !== "unknown")
    .reverse()
    .slice(0, 4)
    .map((e) => {
      const at =
        e.time.kind === "interval"
          ? e.time.start
          : e.time.kind === "instant"
            ? e.time.at
            : "";
      return {
        label: e.title,
        value: new Intl.DateTimeFormat(undefined, {
          timeZone: report.value?.timezone,
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(at)),
        secondary:
          labels[e.source] +
          (e.time.kind === "instant" && e.time.basis === "created"
            ? " · Logged"
            : ""),
        href: e.href,
      };
    }),
);
const partial = computed(() =>
  report.value?.sources.some((s) => s.status === "error"),
);
</script>
<template>
  <WidgetCard
    title="Timeline"
    icon="timeline"
    :href="'/more?view=timeline&day=' + day"
    class="home-designed-widget"
    :aria-busy="loading"
    :refresh-error="partial ? 'Some sources are unavailable.' : undefined"
    @retry="load"
  >
    <WidgetState v-if="loading && !report" title="Loading…" icon="loading" />
    <WidgetState
      v-else-if="error"
      title="Unable to refresh"
      :description="error"
      icon="warning"
      action="Retry"
      @action="load"
    />
    <WidgetRecordList v-else-if="rows.length" :rows="rows" kind="ranking" />
    <p v-else class="widget-empty">No timed events recorded.</p>
  </WidgetCard>
</template>
