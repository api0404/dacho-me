<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import {
  liftStatEntries,
  type LiftCardDetails,
  type LiftStat,
  type LiftStats,
} from "../../../../server/src/domains/fitness-media/lift-card";
import LiftShareCard from "./LiftShareCard.vue";
import type { Item } from "./model";

type Draft = {
  details: LiftCardDetails;
  optionalStats: LiftStats;
  canCheckBodyweight: boolean;
  revision: string;
};
type Share = {
  url: string;
  expiresAt: number | null;
  details: LiftCardDetails & { caption: string };
};
const props = defineProps<{ item: Item }>();
const emit = defineEmits<{ back: [] }>();
const endpoint = `/fitness-media/training/items/${encodeURIComponent(props.item.id)}/share`;
const draft = ref<Draft>();
const share = ref<Share>();
const caption = ref("");
const includeDate = ref(false);
const statistics = ref<LiftStat[]>([]);
const expiry = ref("7d");
const loading = ref(true);
const refreshing = ref(false);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const confirmRevoke = ref(false);
const linkField = ref<HTMLInputElement>();
const canShare = typeof navigator.share === "function";
const details = computed(() => {
  if (share.value) return share.value.details;
  if (!draft.value) return;
  const stats = Object.fromEntries(
    liftStatEntries(draft.value.optionalStats)
      .filter((stat) => statistics.value.includes(stat.key))
      .map((stat) => [stat.key, stat.value]),
  );
  return { ...draft.value.details, stats };
});
const safeStats = computed(() =>
  liftStatEntries(draft.value?.optionalStats).filter(
    (stat) => stat.key !== "bodyweight",
  ),
);
const shownDate = computed(() =>
  share.value
    ? share.value.details.day
    : includeDate.value
      ? details.value?.day
      : null,
);
const shownCaption = computed(
  () => share.value?.details.caption ?? caption.value.trim(),
);
const dateAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
let controller: AbortController | undefined;

async function load() {
  controller?.abort();
  const request = (controller = new AbortController());
  loading.value = !draft.value && !share.value;
  refreshing.value = !loading.value;
  error.value = "";
  try {
    const query = statistics.value.includes("bodyweight")
      ? "?bodyweight=true"
      : "";
    const result = await apiJson<Draft | { share: Share }>(endpoint + query, {
      signal: request.signal,
      cache: "no-store",
    });
    if (request.signal.aborted) return;
    if ("share" in result) {
      share.value = result.share;
      draft.value = undefined;
    } else {
      share.value = undefined;
      draft.value = result;
    }
  } catch (cause) {
    if (!request.signal.aborted)
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not load sharing details.";
  } finally {
    if (!request.signal.aborted) {
      loading.value = false;
      refreshing.value = false;
    }
  }
}

onMounted(() => {
  void load();
});
onUnmounted(() => controller?.abort());

async function publish() {
  if (!draft.value || busy.value || refreshing.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    const { share: link } = await apiJson<{ share: Share }>(endpoint, {
      method: "POST",
      body: JSON.stringify({
        revision: draft.value.revision,
        caption: caption.value,
        includeDate: includeDate.value,
        expiry: expiry.value,
        statistics: statistics.value,
      }),
    });
    share.value = link;
    draft.value = undefined;
    notice.value = "Share link created.";
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not create the share link.";
  } finally {
    busy.value = false;
  }
}

async function copy() {
  if (!share.value) return;
  try {
    await navigator.clipboard.writeText(share.value.url);
    notice.value = "Link copied.";
  } catch {
    linkField.value?.focus();
    linkField.value?.select();
    notice.value = "Select the link to copy it.";
  }
}

async function shareLink() {
  if (!share.value) return;
  try {
    await navigator.share({
      title: share.value.details.title,
      url: share.value.url,
    });
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") return;
    await copy();
  }
}

async function revoke() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await apiJson(endpoint, { method: "DELETE" });
    share.value = undefined;
    confirmRevoke.value = false;
    caption.value = "";
    includeDate.value = false;
    statistics.value = [];
    notice.value = "Share link revoked.";
    await load();
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not revoke the share link.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="lift-share">
    <button
      type="button"
      class="secondary"
      :disabled="busy"
      @click="emit('back')"
    >
      Back to recording
    </button>
    <LoadingSkeleton
      v-if="loading"
      layout="list"
      :count="2"
      label="Loading sharing details…"
    />
    <LiftShareCard
      v-else-if="details"
      :details="details"
      :item="item"
      :day="shownDate"
      :caption="shownCaption"
    />
    <form
      v-if="draft && !loading"
      class="fitness-editor"
      @submit.prevent="publish"
    >
      <fieldset :disabled="busy">
        <label
          >Caption <textarea v-model="caption" rows="2" maxlength="280" />
        </label>
        <label v-if="draft.details.day" class="fitness-checkbox"
          ><input v-model="includeDate" type="checkbox" /> Include date</label
        >
        <div
          v-if="safeStats.length || draft.canCheckBodyweight"
          class="lift-share-options"
          role="group"
          aria-label="Optional statistics"
        >
          <label
            v-for="stat in safeStats"
            :key="stat.key"
            class="fitness-checkbox"
          >
            <input v-model="statistics" type="checkbox" :value="stat.key" />
            {{ stat.label }}
          </label>
          <template v-if="draft.canCheckBodyweight">
            <label class="fitness-checkbox">
              <input
                v-model="statistics"
                type="checkbox"
                value="bodyweight"
                @change="load"
              />
              Load relative to bodyweight
            </label>
            <small v-if="statistics.includes('bodyweight')" role="status">
              {{
                refreshing
                  ? "Checking historical bodyweight…"
                  : draft.optionalStats?.bodyweight
                    ? "Viewers can use this ratio to estimate your bodyweight."
                    : "No eligible bodyweight measurement for this lift."
              }}
            </small>
          </template>
        </div>
        <label
          >Link expires
          <select v-model="expiry">
            <option value="1d">In 1 day</option>
            <option value="7d">In 7 days</option>
            <option value="30d">In 30 days</option>
            <option value="never">Never</option>
          </select>
        </label>
        <p class="muted">
          Anyone with the link can watch this video and see the details above.
        </p>
        <div class="fitness-actions fitness-editor-actions">
          <button type="submit" class="primary" :disabled="refreshing">
            {{ busy ? "Creating link…" : "Create share link" }}
          </button>
        </div>
      </fieldset>
    </form>
    <template v-if="share && !loading">
      <label
        >Share link<input
          ref="linkField"
          :value="share.url"
          type="url"
          readonly
          @focus="($event.target as HTMLInputElement).select()"
      /></label>
      <p v-if="share.expiresAt" class="muted">
        Expires {{ dateAndTime.format(share.expiresAt) }}
      </p>
      <div class="fitness-actions">
        <button v-if="canShare" type="button" @click="shareLink">Share</button>
        <button type="button" @click="copy">Copy link</button>
        <a :href="share.url" target="_blank" rel="noreferrer">Open link</a>
        <button
          v-if="!confirmRevoke"
          type="button"
          @click="confirmRevoke = true"
        >
          Revoke link
        </button>
      </div>
      <InlineNotice v-if="confirmRevoke">
        Revoke access to this share link?
        <div class="fitness-actions">
          <button type="button" :disabled="busy" @click="revoke">Revoke</button>
          <button type="button" :disabled="busy" @click="confirmRevoke = false">
            Keep sharing
          </button>
        </div>
      </InlineNotice>
    </template>
    <InlineNotice v-if="notice" role="status">{{ notice }}</InlineNotice>
    <InlineNotice v-if="error" tone="error">
      {{ error }}
      <button type="button" :disabled="busy" @click="load">
        Refresh sharing details
      </button>
    </InlineNotice>
  </div>
</template>

<style scoped>
.lift-share {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.lift-share-options {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.lift-share-options small {
  margin-inline-start: calc(1.15rem + 8px);
}
.lift-share label input[type="url"] {
  min-width: 0;
  width: 100%;
}
</style>
