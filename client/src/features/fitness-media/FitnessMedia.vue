<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import DateRangePicker from "../../shared/DateRangePicker.vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { appGrants } from "../../shared/mobile/access";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import { formatDay } from "../nutrition/types";
import { kgText } from "../weight/model";
import type { Session } from "../training/model";
import MediaEditor from "./MediaEditor.vue";
import MediaPreview from "./MediaPreview.vue";
import {
  captureLabel,
  comparePhotos,
  exerciseOptions,
  itemTitle,
  perspectiveName,
  trainingLabel,
  type Area,
  type Category,
  type Context,
  type Item,
  type Page,
} from "./model";
import LiftSharePanel from "./LiftSharePanel.vue";
import "./fitness-media.css";

const props = withDefaults(
  defineProps<{ area: Area; sessions?: Session[]; context?: Context }>(),
  { sessions: () => [] },
);
const emit = defineEmits<{ clearContext: [] }>();
const body = computed(() => props.area === "body");
const base = computed(() => "/fitness-media/" + props.area);
const title = computed(() =>
  body.value ? "Progress photos" : "Training media",
);
const category = computed(() =>
  body.value ? ("photo" as const) : ("recording" as const),
);
const items = ref<Item[]>([]);
const nextOffset = ref<number | null>(null);
const loading = ref(false);
const error = ref("");
const exercise = ref("");
const from = ref("");
const to = ref("");
const exerciseChoices = computed(() => exerciseOptions(props.sessions));
const selection = ref<Item[]>([]);
const compareMode = ref(false);
const groups = computed(() => {
  const index = new Map<string, Item[]>();
  for (const item of items.value) {
    const group = index.get(item.day) ?? [];
    group.push(item);
    index.set(item.day, group);
  }
  return index;
});
const comparing = computed(() =>
  selection.value.length === 2 ? (selection.value as [Item, Item]) : null,
);
const photoComparison = computed(() =>
  body.value && comparing.value ? comparePhotos(comparing.value) : null,
);
const comparisonItems = computed(() =>
  photoComparison.value
    ? [photoComparison.value.before, photoComparison.value.after]
    : (comparing.value ?? []),
);
const viewer = ref<Item>();
const sharing = ref(false);
const sheet = ref<InstanceType<typeof AppSheet>>();
const editor = ref<{ category: Category; item?: Item; parent?: Item }>();
const comparingOpen = ref(false);
const analyses = ref<Item[]>([]);
const analysesNext = ref<number | null>(null);
const analysesError = ref("");
const analysesLoading = ref(false);
const hasContext = computed(
  () =>
    !!(
      props.context?.setPageId ||
      props.context?.sessionId ||
      props.context?.exerciseId
    ),
);
const canUseMedia = computed(() => appGrants.value?.files === true);
const dialogTitle = computed(() =>
  editor.value
    ? editor.value.item
      ? "Edit attachment"
      : editor.value.category === "photo"
        ? "Add progress photo"
        : editor.value.category === "analysis"
          ? "Add analysis"
          : "Add recording"
    : sharing.value
      ? "Share recording"
      : comparingOpen.value
        ? body.value
          ? "Compare photos"
          : "Compare recordings"
        : viewer.value
          ? itemTitle(viewer.value)
          : title.value,
);
const dialogOpen = computed(
  () => !!(editor.value || viewer.value || comparingOpen.value),
);
let controller: AbortController | undefined;
let analysisController: AbortController | undefined;
let topRecording: Item | undefined;

async function load(more = false, quiet = false) {
  if (!canUseMedia.value) return;
  const revision = refresh.freshness.capture();
  controller?.abort();
  const request = (controller = new AbortController());
  const query = new URLSearchParams({
    offset: String(more ? nextOffset.value : 0),
  });
  if (props.context?.setPageId) query.set("setPageId", props.context.setPageId);
  else {
    if (props.context?.sessionId)
      query.set("sessionId", props.context.sessionId);
    if (props.context?.exerciseId || exercise.value)
      query.set("exerciseId", props.context?.exerciseId || exercise.value);
  }
  if (from.value) query.set("from", from.value);
  if (to.value) query.set("to", to.value);
  loading.value = true;
  error.value = "";
  if (!more && !quiet) items.value = [];
  try {
    const result = await apiJson<Page>(`${base.value}?${query}`, {
      signal: request.signal,
    });
    if (request.signal.aborted) return;
    if (more) {
      const loaded = new Set(items.value.map((item) => item.id));
      items.value = [
        ...items.value,
        ...result.items.filter((item) => !loaded.has(item.id)),
      ];
    } else items.value = result.items;
    nextOffset.value = result.nextOffset;
    selection.value = selection.value.map(
      (item) => result.items.find((result) => result.id === item.id) ?? item,
    );
    refresh.freshness.markFresh(revision);
  } catch (cause) {
    if (!request.signal.aborted)
      error.value = errorMessage(cause, "Could not load media.");
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}

const refresh = useRecordRefresh({
  domains: ["fitness-media"],
  isActive: () =>
    location.pathname.replace(/\/$/, "") ===
    (body.value ? "/weight" : "/training"),
  canRefresh: () =>
    canUseMedia.value && !editor.value && !loading.value && !dialogOpen.value,
  load: () => load(false, true),
});
watch([exercise, from, to, () => props.context], () => {
  void load();
});
watch(canUseMedia, (allowed) => {
  if (allowed) void load();
  else {
    controller?.abort();
    items.value = [];
    selection.value = [];
    close();
  }
});
onMounted(() => {
  void load();
});
onUnmounted(() => {
  controller?.abort();
  analysisController?.abort();
});

function toggleCompare(item: Item) {
  const index = selection.value.findIndex((other) => other.id === item.id);
  if (index >= 0)
    selection.value = selection.value.filter((other) => other.id !== item.id);
  else if (selection.value.length < 2)
    selection.value = [...selection.value, item];
}
function close() {
  sharing.value = false;
  viewer.value = undefined;
  editor.value = undefined;
  comparingOpen.value = false;
  topRecording = undefined;
  analysisController?.abort();
}
async function loadAnalyses(parent: Item, more = false) {
  analysisController?.abort();
  const request = (analysisController = new AbortController());
  analysesLoading.value = true;
  analysesError.value = "";
  if (!more) analyses.value = [];
  try {
    const result = await apiJson<Page>(
      `${base.value}?parentId=${encodeURIComponent(parent.id)}&offset=${more ? analysesNext.value : 0}`,
      { signal: request.signal },
    );
    if (request.signal.aborted) return;
    analyses.value = more ? [...analyses.value, ...result.items] : result.items;
    analysesNext.value = result.nextOffset;
  } catch (cause) {
    if (!request.signal.aborted)
      analysesError.value = errorMessage(cause, "Could not load analyses.");
  } finally {
    if (!request.signal.aborted) analysesLoading.value = false;
  }
}
function open(item: Item) {
  sharing.value = false;
  viewer.value = item;
  editor.value = undefined;
  if (item.category === "recording") {
    topRecording = item;
    void loadAnalyses(item);
  }
}
async function saved(removed = false) {
  const { item, parent } = editor.value ?? {};
  if (removed && item)
    selection.value = selection.value.filter((other) => other.id !== item.id);
  const recording =
    parent ?? (item?.category === "analysis" ? topRecording : undefined);
  if (recording) {
    try {
      const result = await apiJson<Page>(
        `${base.value}?id=${encodeURIComponent(recording.id)}`,
      );
      if (result.items[0]) open(result.items[0]);
      else close();
    } catch {
      close();
    }
  } else close();
  await load(false, true);
}
</script>

<template>
  <section class="fitness-gallery page-section-flush">
    <PageToolbar :title="title" class="fitness-toolbar">
      <template v-if="canUseMedia">
        <button
          v-if="items.length || compareMode"
          type="button"
          class="secondary"
          :aria-pressed="compareMode"
          @click="
            compareMode = !compareMode;
            selection = [];
          "
        >
          Compare
        </button>
        <button type="button" class="primary" @click="editor = { category }">
          {{ body ? "Add photo" : "Add recording" }}
        </button>
      </template>
    </PageToolbar>
    <p v-if="!canUseMedia" class="muted">
      Library access is required to store fitness media.
    </p>
    <template v-else>
      <div
        v-if="!body"
        class="fitness-filters"
        role="group"
        aria-label="Recording filters"
      >
        <label
          v-if="!hasContext && exerciseChoices.length"
          class="fitness-filter-exercise"
          >Exercise
          <select v-model="exercise" aria-label="Filter by exercise">
            <option value="">All exercises</option>
            <option
              v-for="option in exerciseChoices"
              :key="option.id"
              :value="option.id"
            >
              {{ option.label }}
            </option>
          </select>
        </label>
        <DateRangePicker
          v-model:from="from"
          v-model:to="to"
          to-label="To"
          from-aria-label="Capture date from"
          to-aria-label="Capture date to"
          :ordered="false"
        />
        <button
          v-if="hasContext"
          class="fitness-filter-reset"
          type="button"
          @click="emit('clearContext')"
        >
          Show all recordings
        </button>
      </div>
      <p v-if="hasContext" class="muted">
        {{
          context?.label ||
          (context?.setPageId
            ? "Recordings for this set"
            : context?.sessionId
              ? "Recordings for this workout"
              : "Recordings for this exercise")
        }}
      </p>
      <div v-if="compareMode" class="fitness-compare-controls">
        <span aria-live="polite"
          >{{ selection.length }} of 2 selected<span v-if="body">
            · Choose the same perspective for a closer comparison.</span
          ></span
        >
        <button
          type="button"
          :disabled="!comparing"
          @click="comparingOpen = true"
        >
          {{ body ? "Compare photos" : "Compare recordings" }}
        </button>
      </div>
      <InlineNotice v-if="error" tone="error"
        >{{ error }}
        <button type="button" @click="load()">Retry</button></InlineNotice
      >
      <LoadingSkeleton
        v-if="loading && !items.length"
        layout="cards"
        label="Loading media…"
      />
      <p
        v-else-if="!items.length && !error"
        class="dashboard-panel dashboard-inset muted"
      >
        {{
          body
            ? "Add a progress photo from your camera, photo library, or Library."
            : hasContext || exercise || from || to
              ? "No recordings match these filters."
              : "Add an exercise video or image. You can link it to a workout after it imports."
        }}
      </p>
      <section v-for="[day, dayItems] in groups" :key="day" class="fitness-day">
        <h3>{{ formatDay(day) }}</h3>
        <div class="fitness-cards">
          <article
            v-for="item in dayItems"
            :key="item.id"
            class="dashboard-panel fitness-card"
          >
            <button
              type="button"
              class="fitness-view-button"
              :aria-label="`View ${item.name}`"
              @click="open(item)"
            >
              <MediaPreview :item="item" />
            </button>
            <div class="fitness-card-caption">
              <strong>{{ itemTitle(item) }}</strong>
              <span v-if="item.weight">{{ kgText(item.weight.kg) }} kg</span>
              <small v-if="trainingLabel(item)">{{
                trainingLabel(item)
              }}</small>
              <small v-if="item.attachmentCount"
                >{{ item.attachmentCount }}
                {{
                  item.attachmentCount === 1 ? "analysis" : "analyses"
                }}</small
              >
              <small
                v-if="
                  item.training?.unresolved ||
                  (item.bodyId && !item.measurement)
                "
                class="muted"
                >Linked record unavailable</small
              >
              <label v-if="compareMode" class="fitness-checkbox">
                <input
                  type="checkbox"
                  :aria-label="`Compare ${item.name}`"
                  :checked="selection.some((other) => other.id === item.id)"
                  :disabled="
                    selection.length === 2 &&
                    !selection.some((other) => other.id === item.id)
                  "
                  @change="toggleCompare(item)"
                />
                Compare
              </label>
            </div>
          </article>
        </div>
      </section>
      <button
        v-if="nextOffset !== null && items.length"
        type="button"
        :disabled="loading"
        @click="load(true)"
      >
        Show older media
      </button>
    </template>

    <AppSheet
      ref="sheet"
      class="fitness-sheet"
      :class="{
        'fitness-fullscreen': !editor && !sharing && (viewer || comparingOpen),
      }"
      :open="dialogOpen"
      :title="dialogTitle"
      :close-text="editor ? 'Cancel' : 'Done'"
      @close="close"
    >
      <MediaEditor
        v-if="editor"
        :key="editor.item?.id ?? editor.category"
        :area="area"
        :category="editor.category"
        :item="editor.item"
        :parent="editor.parent"
        :context="context"
        :sessions="sessions"
        @saved="saved()"
        @removed="saved(true)"
        @upload-started="sheet?.dismiss()"
      />
      <template v-else-if="comparingOpen && comparing">
        <p v-if="photoComparison" class="fitness-comparison-summary">
          {{ photoComparison.duration }} apart<span
            v-if="photoComparison.difference !== null"
          >
            · Weight change {{ photoComparison.difference }}</span
          >
        </p>
        <div class="fitness-comparison">
          <figure v-for="item in comparisonItems" :key="item.id">
            <MediaPreview :item="item" full />
            <figcaption>
              <strong>{{ captureLabel(item) }}</strong>
              <span
                >{{ itemTitle(item)
                }}<template v-if="item.weight">
                  · {{ kgText(item.weight.kg) }} kg</template
                ></span
              >
              <small v-if="!body && trainingLabel(item)">{{
                trainingLabel(item)
              }}</small>
            </figcaption>
          </figure>
        </div>
      </template>
      <LiftSharePanel
        v-else-if="viewer && sharing"
        :item="viewer"
        @back="sharing = false"
      />
      <template v-else-if="viewer">
        <MediaPreview :item="viewer" full />
        <p>
          {{ captureLabel(viewer)
          }}<template v-if="viewer.perspective && viewer.category !== 'photo'">
            · {{ perspectiveName(viewer.perspective) }}</template
          >
          <template v-if="viewer.weight">
            · {{ kgText(viewer.weight.kg) }} kg</template
          >
        </p>
        <p v-if="trainingLabel(viewer)">{{ trainingLabel(viewer) }}</p>
        <p v-if="viewer.notes" class="fitness-notes">{{ viewer.notes }}</p>
        <p
          v-if="
            viewer.training?.unresolved ||
            (viewer.bodyId && !viewer.measurement)
          "
          class="muted"
        >
          Linked record unavailable.
        </p>
        <p v-if="viewer.measurement">
          Body measurement, {{ formatDay(viewer.measurement.day) }} ·
          {{
            viewer.measurement.values
              .map((value) => `${value.field} ${value.value}`)
              .join(", ")
          }}
        </p>
        <div class="fitness-actions">
          <button
            v-if="viewer.category === 'analysis' && topRecording"
            type="button"
            @click="open(topRecording)"
          >
            Back to recording
          </button>
          <button
            v-if="
              viewer.category === 'recording' &&
              viewer.mime.startsWith('video/')
            "
            type="button"
            @click="sharing = true"
          >
            Share PR
          </button>
          <button
            type="button"
            @click="editor = { category: viewer.category, item: viewer }"
          >
            Edit details
          </button>
          <a :href="viewer.downloadUrl">Download</a>
        </div>
        <section
          v-if="viewer.category === 'recording'"
          class="fitness-analyses"
        >
          <PageToolbar title="Analyses">
            <button
              type="button"
              @click="editor = { category: 'analysis', parent: viewer }"
            >
              Add analysis
            </button>
          </PageToolbar>
          <LoadingSkeleton
            v-if="analysesLoading"
            layout="list"
            :count="2"
            label="Loading analyses…"
          />
          <InlineNotice v-if="analysesError" tone="error"
            >{{ analysesError }}
            <button type="button" @click="loadAnalyses(viewer)">Retry</button>
          </InlineNotice>
          <ul v-if="analyses.length">
            <li v-for="item in analyses" :key="item.id">
              <button type="button" @click="open(item)">{{ item.name }}</button>
            </li>
          </ul>
          <button
            v-if="analysesNext !== null && !analysesLoading && analyses.length"
            type="button"
            @click="loadAnalyses(viewer, true)"
          >
            Show more analyses
          </button>
        </section>
      </template>
    </AppSheet>
  </section>
</template>
