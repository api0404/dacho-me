<script setup lang="ts">
import { formatDuration } from "../../shared/format";
import { computed, onMounted, ref, watch } from "vue";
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
// Home shows the newest few; the Activity page lists every suggestion.
const props = defineProps<{ preview?: boolean }>();
const previewSize = 2;
const items = ref<Suggestion[]>([]),
  expanded = ref(false),
  busy = ref(""),
  loading = ref(false),
  error = ref("");
const shown = computed(() =>
  props.preview && !expanded.value
    ? items.value.slice(0, previewSize)
    : items.value,
);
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
function time(instant: string, timezone: string) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instant));
}
async function decide(
  chosen: Suggestion[],
  decision: "confirmed" | "dismissed",
) {
  if (busy.value) return;
  error.value = "";
  try {
    // One at a time: a failure leaves the remaining suggestions to decide.
    for (const { key } of chosen) {
      busy.value = key;
      await apiJson(base + "/decision", {
        method: "POST",
        body: JSON.stringify({ key, decision }),
      });
      items.value = items.value.filter((item) => item.key !== key);
    }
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
    class="dashboard-panel dashboard-inset activity-suggestions"
    aria-labelledby="activity-suggestions-heading"
  >
    <header>
      <h2 id="activity-suggestions-heading">Suggested activities</h2>
      <button
        v-if="items.length > 1"
        type="button"
        :disabled="!!busy"
        @click="decide([...items], 'confirmed')"
      >
        Confirm all {{ items.length }}
      </button>
    </header>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <ul>
      <li v-for="item in shown" :key="item.key" :aria-busy="busy === item.key">
        <div>
          <strong>{{ item.sport }}</strong><small
            >{{ formatDay(item.day) }} · {{ item.location }} ·
            {{ item.method === "inferred" ? "about " : ""
            }}{{ formatDuration(item.durationSeconds) }}</small
          ><small
            >{{ time(item.startedAt, item.timezone) }}–{{
              time(item.completedAt, item.timezone)
            }}</small
          >
        </div>
        <button
          type="button"
          class="suggestion-action"
          :aria-label="`Dismiss ${item.sport} on ${formatDay(item.day)}`"
          title="Dismiss"
          :disabled="!!busy"
          @click="decide([item], 'dismissed')"
        >
          <AppIcon name="close" :size="18" />
        </button>
        <button
          type="button"
          class="suggestion-action dashboard-primary"
          :aria-label="`Confirm ${item.sport} on ${formatDay(item.day)}`"
          title="Confirm"
          :disabled="!!busy"
          @click="decide([item], 'confirmed')"
        >
          <AppIcon
            :name="busy === item.key ? 'loading' : 'check'"
            :class="{ 'icon-spinning': busy === item.key }"
            :size="18"
          />
        </button>
      </li>
    </ul>
    <small class="muted">Based on your time at a place.</small>
    <button
      v-if="preview && items.length > previewSize"
      type="button"
      class="suggestions-toggle"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? "Show fewer" : `Show ${items.length - previewSize} more` }}
    </button>
  </section>
</template>
<style scoped>
.activity-suggestions > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 44px;
}
.activity-suggestions h2 {
  margin: 0;
}
.activity-suggestions ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.activity-suggestions li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  padding-block: 8px;
}
.activity-suggestions li + li {
  border-top: 1px solid var(--line);
}
.activity-suggestions li > div {
  min-width: 0;
  overflow-wrap: anywhere;
}
.activity-suggestions strong,
.activity-suggestions li small {
  display: block;
}
.activity-suggestions strong::first-letter {
  text-transform: uppercase;
}
.activity-suggestions li small {
  color: var(--muted);
}
.activity-suggestions .suggestion-action {
  display: grid;
  place-items: center;
  inline-size: 44px;
  min-block-size: 44px;
  padding: 0;
}
.activity-suggestions > small {
  display: block;
  padding-top: 8px;
  color: var(--muted);
}
.activity-suggestions .suggestions-toggle {
  display: block;
  min-height: 44px;
  padding-inline: 0;
  border: 0;
  background: none;
  color: var(--accent);
}
</style>
