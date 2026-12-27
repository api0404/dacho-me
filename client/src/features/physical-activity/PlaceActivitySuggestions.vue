<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { formatDay } from "../nutrition/types";
import InlineNotice from "../../shared/InlineNotice.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
type Suggestion = {
  key: string;
  sport: string;
  location: string;
  day: string;
  durationSeconds: number;
  startedAt: string;
  completedAt: string;
  timezone: string;
  method: string;
  reconstructedSeconds: number;
};
const items = ref<Suggestion[]>([]),
  busy = ref(""),
  loading = ref(false),
  error = ref("");
const base = "/training/sports/place-suggestions";
const refresh = useRecordRefresh({
  domains: ["training"],
  isActive: () => ["/home", "/training"].includes(location.pathname),
  canRefresh: () => !loading.value && !busy.value,
  load,
});
async function load() {
  const capture = refresh.freshness.capture(),
    owner = appUser.value?.id;
  if (!owner) return;
  loading.value = true;
  try {
    const result = await apiJson<{ items: Suggestion[] }>(base);
    if (owner === appUser.value?.id) {
      items.value = Array.isArray(result.items) ? result.items : [];
      refresh.freshness.markFresh(capture);
    }
  } catch {
    if (owner === appUser.value?.id) items.value = [];
  } finally {
    loading.value = false;
  }
}
watch(
  () => appUser.value?.id,
  () => {
    items.value = [];
    error.value = "";
    void load();
  },
);
onMounted(load);
function duration(seconds: number) {
  const m = Math.round(seconds / 60);
  return (m >= 60 ? Math.floor(m / 60) + "h " : "") + (m % 60) + "min";
}
function time(instant: string, timezone: string) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instant));
}
async function decide(item: Suggestion, decision: "confirmed" | "dismissed") {
  if (busy.value) return;
  busy.value = item.key;
  error.value = "";
  try {
    await apiJson(base + "/decision", {
      method: "POST",
      body: JSON.stringify({ key: item.key, decision }),
    });
    items.value = items.value.filter((s) => s.key !== item.key);
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : "Could not update suggestion.";
  } finally {
    busy.value = "";
    await load();
  }
}
</script>
<template>
  <section
    v-if="items.length || error"
    class="dashboard-panel dashboard-inset dashboard-stack"
  >
    <h2>Suggested activities</h2>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <article
      v-for="item in items"
      :key="item.key"
      class="place-activity-suggestion"
    >
      <div class="activity-session-link">
        <AppIcon name="activity" :size="22" />
        <div class="activity-session-content">
          <strong>{{ item.sport }}</strong><small
            >{{ formatDay(item.day) }} · {{ item.location }}</small
          ><small
            >{{ time(item.startedAt, item.timezone) }}–{{
              time(item.completedAt, item.timezone)
            }}
            ·
            {{
              item.method === "inferred" ? "Estimated visit" : "Places visit"
            }}</small
          >
        </div>
        <strong>{{ duration(item.durationSeconds) }}</strong>
      </div>
      <div class="page-toolbar-controls">
        <button
          type="button"
          :disabled="!!busy"
          @click="decide(item, 'dismissed')"
        >
          Dismiss</button
        ><button
          type="button"
          class="dashboard-primary"
          :disabled="!!busy"
          @click="decide(item, 'confirmed')"
        >
          Confirm activity
        </button>
      </div>
    </article>
    <small class="muted"
      >Duration is time at the location, not playing time.</small
    >
  </section>
</template>
<style scoped>
.activity-session-content {
  flex: 1;
  min-width: 0;
}
.place-activity-suggestion + .place-activity-suggestion {
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.place-activity-suggestion .page-toolbar-controls {
  justify-content: flex-end;
  flex-wrap: wrap;
}
</style>
