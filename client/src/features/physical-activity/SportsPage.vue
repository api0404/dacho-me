<script setup lang="ts">
import { normalizeSearch } from "../../shared/searchText";
import { accountTimezone, zonedInstant } from "../../shared/calendar";
import { errorMessage } from "../../shared/errorMessage";
import { formatDuration } from "../../shared/format";
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import DatePicker from "../../shared/DatePicker.vue";
import TimePicker from "../../shared/TimePicker.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import { useLocationUrl } from "../../shared/useLocationUrl";
import { navigate, contextualBack } from "../../shared/navigation";
import { today, formatDay } from "../nutrition/types";
import { sessionTitle as title, sessionWeeks } from "./sessions";
import StepsSummary from "../activity/StepsSummary.vue";
import { useViewState } from "../../shared/mobile/runtime";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import SkiDetail from "./SkiDetail.vue";
import PlaceActivitySuggestions from "./PlaceActivitySuggestions.vue";
import PlaceActivityRules from "./PlaceActivityRules.vue";
import { appUser, appGrants } from "../../shared/mobile/access";
const placesAllowed = computed(
  () => appUser.value?.role === "admin" || appGrants.value?.places === true,
);
const placeRulesOpen = ref(false);
type Session = {
  id: string;
  sport: string;
  day: string;
  durationSeconds: number | null;
  durationKind: string;
  intervalSource?: "skiline_graph" | "manual" | null;
  title: string;
  location: string;
  notes: string;
  origin: string;
  rpe: number | null;
  sourceCount: number;
  source?: string;
  reviewRequired: boolean;
  startedAt: string | null;
  completedAt: string | null;
  timezone: string | null;
};
type Page = { items: Session[]; nextOffset: number | null };
const base = "/training/sports";
const { url, follow } = useLocationUrl();
const detailId = computed(() => url.value.searchParams.get("sportSession"));
const sessions = ref<Session[]>([]),
  nextOffset = ref<number | null>(null),
  loading = ref(false),
  loaded = ref(false),
  error = ref("");
const sportFilter = useViewState("sport-filter", ""),
  from = useViewState("sport-from", ""),
  to = useViewState("sport-to", "");
const search = useViewState("sport-search", "");
/** A linked day shows on its own and leaves the saved filters alone. */
const linkedDay = computed(() => {
  const value = url.value.searchParams.get("date");
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Date.parse(value)
    ? value
    : "";
});
const visibleSessions = computed(() =>
  sessions.value.filter(
    (s) =>
      linkedDay.value ||
      [s.title, s.sport, s.location, s.day].some((value) =>
        normalizeSearch(value ?? "").includes(normalizeSearch(search.value)),
      ),
  ),
);
const dayHeading = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const linkedDayLabel = computed(() =>
  linkedDay.value
    ? dayHeading.format(new Date(linkedDay.value + "T12:00:00Z"))
    : "",
);
const weeks = computed(() =>
  linkedDay.value
    ? visibleSessions.value.length
      ? [
          {
            start: linkedDay.value,
            label:
              visibleSessions.value.length +
              (visibleSessions.value.length === 1
                ? " activity"
                : " activities"),
            summary: "",
            sessions: visibleSessions.value,
          },
        ]
      : []
    : sessionWeeks(visibleSessions.value, today(), nextOffset.value !== null),
);
const originalInterval = ref<{
  startedAt: string;
  completedAt: string;
  timezone: string;
}>();
const filtersOpen = ref(false);
const annotationsOnly = computed(
  () => !!editing.value && editing.value.origin !== "manual",
);
const skiEditor = computed(() => editing.value?.origin === "skiline");
const restoreGraphInterval = ref(false);
const initialSkiTimes = ref({ start: "", end: "" });
const editor = ref(false),
  sheet = ref<InstanceType<typeof AppSheet>>(),
  advanced = ref(false),
  saving = ref(false),
  editError = ref(""),
  editing = ref<Session>();
const sport = ref(""),
  name = ref(""),
  day = ref(today()),
  minutes = ref(""),
  rpe = ref(""),
  notes = ref(""),
  location = ref(""),
  start = ref(""),
  end = ref("");
const sports = [
  "Bouldering",
  "Table tennis",
  "Alpine skiing",
  "Volleyball",
  "Hiking",
  "Swimming",
  "Cycling",
  "Running",
];
const recentSports = ref<string[]>([]);
const presets = computed(() =>
  [...new Set([...recentSports.value, ...sports])].slice(0, 6),
);
const requestId = ref(crypto.randomUUID());
let readVersion = 0;
const refresh = useRecordRefresh({
  domains: ["training"],
  isActive: () => !detailId.value,
  canRefresh: () => !loading.value,
  load: () => load(),
});
async function load(offset = 0) {
  const version = ++readVersion,
    capture = refresh.freshness.capture();
  loading.value = true;
  error.value = "";
  try {
    const query = new URLSearchParams({ offset: String(offset) });
    if (linkedDay.value) {
      query.set("from", linkedDay.value);
      query.set("to", linkedDay.value);
    } else {
      if (sportFilter.value) query.set("sport", sportFilter.value);
      if (from.value) query.set("from", from.value);
      if (to.value) query.set("to", to.value);
    }
    const result = await apiJson<Page>(base + "?" + query, {
      cache: "no-store",
    });
    if (version !== readVersion) return;
    sessions.value = offset
      ? [...sessions.value, ...result.items]
      : result.items;
    nextOffset.value = result.nextOffset;
    loaded.value = true;
    refresh.freshness.markFresh(capture);
  } catch (e) {
    if (version === readVersion)
      error.value = errorMessage(e, "Could not load sessions.");
  } finally {
    if (version === readVersion) loading.value = false;
  }
}
onMounted(() => {
  void load();
  void apiJson<Page>(base + "?limit=100")
    .then((result) => {
      recentSports.value = [
        ...new Set(
          result.items
            .filter((s) => s.origin !== "training")
            .map((s) => s.sport),
        ),
      ];
    })
    .catch(() => {});
});
watch(
  () => url.value.searchParams.get("action"),
  (action) => {
    if (action === "log") {
      navigate("/training#all-sessions", { replace: true });
      open();
    }
  },
  { immediate: true, flush: "post" },
);
watch(linkedDay, () => {
  loaded.value = false;
  sessions.value = [];
  if (!detailId.value) void load();
});
watch([sportFilter, from, to], () => {
  void load();
});
watch(detailId, (id, previous) => {
  if (!id && previous) void load();
});
const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekday = (day: string) => dayFormat.format(new Date(day + "T12:00:00Z"));
const duration = (seconds: number | null) =>
  seconds === null ? "Unknown duration" : formatDuration(seconds);
const sourceLabel = (s: Session) =>
  s.origin === "skiline"
    ? "Skiline"
    : s.source === "places"
      ? "Places"
      : s.origin === "manual"
        ? "Manual entry"
        : "Training";
const timeLabel = (s: Session) => {
  if (!s.startedAt || !s.completedAt) return "";
  const fmt = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: s.timezone ?? accountTimezone.value,
  });
  return (
    fmt.format(new Date(s.startedAt)) +
    "–" +
    fmt.format(new Date(s.completedAt)) +
    (s.intervalSource === "skiline_graph" ? " (estimated)" : "")
  );
};
const href = (s: Session) =>
  s.origin === "training"
    ? "/training?session=" + encodeURIComponent(s.id) + "#sessions"
    : "/training?sportSession=" + encodeURIComponent(s.id) + "#all-sessions";
function open(s?: Session) {
  editing.value = s;
  requestId.value = crypto.randomUUID();
  sport.value = s?.sport ?? "";
  name.value = s?.title ?? "";
  day.value = s?.day ?? today();
  minutes.value =
    s?.durationSeconds == null ? "" : String(s.durationSeconds / 60);
  rpe.value = s?.rpe == null ? "" : String(s.rpe);
  notes.value = s?.notes ?? "";
  location.value = s?.location ?? "";
  start.value = "";
  end.value = "";
  restoreGraphInterval.value = false;
  if (s?.origin === "skiline" && s.timezone && s.startedAt && s.completedAt) {
    const clock = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: s.timezone,
    });
    start.value = clock.format(new Date(s.startedAt));
    end.value = clock.format(new Date(s.completedAt));
  }
  initialSkiTimes.value = { start: start.value, end: end.value };
  originalInterval.value =
    s?.startedAt && s.completedAt && s.timezone
      ? {
          startedAt: s.startedAt,
          completedAt: s.completedAt,
          timezone: s.timezone,
        }
      : undefined;
  advanced.value = !!s;
  editError.value = "";
  editor.value = true;
}
function close() {
  editor.value = false;
}
async function save() {
  if (saving.value) return;
  saving.value = true;
  editError.value = "";
  try {
    if (annotationsOnly.value && editing.value) {
      const changed =
        skiEditor.value &&
        (restoreGraphInterval.value ||
          start.value !== initialSkiTimes.value.start ||
          end.value !== initialSkiTimes.value.end);
      if (
        changed &&
        !restoreGraphInterval.value &&
        (!start.value || !end.value || start.value >= end.value)
      )
        throw Error("Enter both start and end, with end after start.");
      const interval = changed
        ? restoreGraphInterval.value
          ? null
          : {
              start: start.value,
              end: end.value,
              timezone: editing.value.timezone ?? accountTimezone.value,
            }
        : undefined;
      await apiJson(base + "/" + editing.value.id + "/annotations", {
        method: "PATCH",
        body: JSON.stringify({
          requestId: requestId.value,
          rpe: rpe.value === "" ? null : Number(rpe.value),
          notes: notes.value,
          ...(interval !== undefined ? { interval } : {}),
        }),
      });
      if (selected.value?.id === editing.value.id)
        selected.value = await apiJson<Session>(base + "/" + editing.value.id, {
          cache: "no-store",
        });
      sheet.value?.dismiss();
      close();
      await load();
      return;
    }
    if (Boolean(start.value) !== Boolean(end.value))
      throw Error("Enter both start and end.");
    const startedAt = zonedInstant(day.value, start.value),
      completedAt = zonedInstant(day.value, end.value);
    if (start.value && end.value && !(startedAt && completedAt))
      throw Error("This time is skipped by the clock change on that day.");
    const interval: {
      startedAt?: string;
      completedAt?: string;
      timezone?: string;
    } =
      startedAt && completedAt
        ? {
            startedAt: startedAt.toISOString(),
            completedAt: completedAt.toISOString(),
            timezone: accountTimezone.value,
          }
        : originalInterval.value &&
            day.value === editing.value?.day &&
            minutes.value === String((editing.value?.durationSeconds ?? 0) / 60)
          ? originalInterval.value
          : {};
    const payload = {
      requestId: requestId.value,
      sport: sport.value,
      day: day.value,
      title: name.value,
      ...interval,
      ...(minutes.value && !interval.startedAt
        ? { durationSeconds: Math.round(Number(minutes.value) * 60) }
        : {}),
      ...(rpe.value ? { rpe: Number(rpe.value) } : {}),
      notes: notes.value,
      location: location.value,
    };
    await apiJson(base + (editing.value ? "/" + editing.value.id : ""), {
      method: editing.value ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    recentSports.value = [
      sport.value,
      ...recentSports.value.filter((name) => name !== sport.value),
    ];
    sheet.value?.dismiss();
    close();
    await load();
  } catch (e) {
    editError.value = errorMessage(e, "Could not save activity.");
  } finally {
    saving.value = false;
  }
}
async function remove(s: Session) {
  if (!confirm("Delete this manual activity?")) return;
  try {
    await apiJson(base + "/" + s.id, { method: "DELETE" });
    navigate("/training#all-sessions");
    await load();
  } catch (e) {
    error.value = errorMessage(e, "Could not delete activity.");
  }
}
const selected = ref<Session>();
const detailError = ref("");
watch(
  detailId,
  async (id) => {
    selected.value = undefined;
    detailError.value = "";
    if (!id) return;
    try {
      const s = await apiJson<Session>(base + "/" + encodeURIComponent(id));
      if (detailId.value === id) selected.value = s;
    } catch (e) {
      if (detailId.value === id)
        detailError.value = errorMessage(e, "Activity unavailable.");
    }
  },
  { immediate: true },
);
watch(editor, (open) => {
  const id = detailId.value;
  if (!open && id)
    void apiJson<Session>(base + "/" + encodeURIComponent(id))
      .then((s) => {
        if (detailId.value === id) selected.value = s;
      })
      .catch(() => {});
});
</script>
<template>
  <div class="dashboard-stack">
    <template v-if="detailId">
      <article class="workout-detail sport-detail">
        <a
          class="workout-back sport-back"
          href="/training#all-sessions"
          data-app-navigation="ignore"
          @click.prevent="contextualBack('/training#all-sessions')"
          ><AppIcon name="back" :size="18" /> Sessions</a
        >
        <InlineNotice v-if="detailError" tone="error">{{
          detailError
        }}</InlineNotice>
        <LoadingSkeleton v-else-if="!selected" label="Loading activity…" />
        <template v-else>
          <header class="sport-detail-header">
            <div class="sport-title-row">
              <h1>{{ title(selected) }}</h1>
              <button
                type="button"
                class="toolbar-icon-button sport-edit"
                aria-label="Edit activity"
                @click="open(selected)"
              >
                <AppIcon name="edit" :size="19" />
              </button>
            </div>
            <p class="muted workout-metadata">
              {{ formatDay(selected.day)
              }}<template v-if="selected.sport !== title(selected)">
                · {{ selected.sport }}</template
              ><template v-if="selected.location">
                · {{ selected.location }}</template
              ><template v-if="timeLabel(selected)">
                · {{ timeLabel(selected) }}</template
              >
            </p>
            <dl class="workout-kpis sport-kpis">
              <div>
                <dt>
                  {{
                    selected.source === "places"
                      ? "Visit duration"
                      : selected.origin === "skiline"
                        ? "Skiline duration"
                        : "Duration"
                  }}
                </dt>
                <dd>{{ duration(selected.durationSeconds) }}</dd>
              </div>
              <div>
                <dt>Session RPE</dt>
                <dd>
                  <button
                    type="button"
                    class="sport-effort"
                    @click="open(selected)"
                    :aria-label="
                      selected.rpe == null
                        ? 'Add session effort'
                        : 'Edit session effort'
                    "
                  >
                    {{ selected.rpe == null ? "Add" : selected.rpe + "/10" }}
                  </button>
                </dd>
              </div>
            </dl>
            <p v-if="selected.notes" class="sport-notes">
              {{ selected.notes }}
            </p>
            <p class="muted sport-source">
              {{ sourceLabel(selected)
              }}<template v-if="selected.source === 'places'">
                · Time at location</template
              >
            </p>
          </header>
          <SkiDetail
            v-if="selected.origin === 'skiline'"
            :id="selected.id"
            :review-required="selected.reviewRequired"
          />
          <footer
            v-if="selected.origin === 'manual'"
            class="sport-detail-footer"
          >
            <button
              type="button"
              class="sport-delete"
              @click="remove(selected)"
            >
              Delete activity
            </button>
          </footer>
        </template>
      </article>
    </template>
    <template v-else>
      <template v-if="!linkedDay">
        <PlaceActivitySuggestions v-if="placesAllowed" />
        <StepsSummary />
      </template>
      <PageToolbar v-if="linkedDay" :title="linkedDayLabel">
        <a class="module-link" href="/training#all-sessions">All sessions</a>
      </PageToolbar>
      <PageToolbar v-else title="History"
        ><button
          v-if="placesAllowed"
          type="button"
          @click="placeRulesOpen = true"
        >
          Activity rules</button
        ><button type="button" @click="filtersOpen = true">
          Filters{{ sportFilter || from || to ? " • active" : "" }}
        </button></PageToolbar
      >
      <input
        v-if="!linkedDay"
        v-model="search"
        type="search"
        aria-label="Filter sessions"
        placeholder="Search loaded activities"
      />
      <AppSheet
        :open="filtersOpen"
        title="Session filters"
        close-text="Done"
        @close="filtersOpen = false"
        ><div class="activity-editor">
          <label
            >Sport<select v-model="sportFilter">
              <option value="">All sports</option>
              <option>Strength training</option>
              <option v-for="name in sports" :key="name">{{ name }}</option>
              <option
                v-for="name in [
                  ...new Set(sessions.map((s) => s.sport)),
                ].filter(
                  (s) => !sports.includes(s) && s !== 'Strength training',
                )"
                :key="name"
              >
                {{ name }}
              </option>
            </select></label
          ><label>From<DatePicker v-model="from" label="From" /></label
          ><label>To<DatePicker v-model="to" label="To" /></label
          ><button
            type="button"
            @click="
              sportFilter = '';
              from = '';
              to = '';
            "
          >
            Clear filters
          </button>
        </div></AppSheet
      >

      <InlineNotice v-if="error" tone="error"
        >{{ error }}
        <button type="button" @click="load()">Retry</button></InlineNotice
      >
      <LoadingSkeleton
        v-if="!loaded && !error"
        layout="list"
        label="Loading sessions…"
      />
      <section v-else class="dashboard-panel dashboard-inset">
        <p v-if="loaded && !visibleSessions.length" class="muted">
          {{
            linkedDay ? "No activities on this day." : "No matching activities."
          }}
        </p>
        <div
          v-for="week in weeks"
          :key="week.start"
          class="activity-week-group"
        >
          <header class="activity-week-heading">
            <h3>{{ week.label }}</h3>
            <span v-if="week.summary">{{ week.summary }}</span>
          </header>
          <a
            v-for="s in week.sessions"
            :key="s.origin + ':' + s.id"
            class="activity-session-link"
            :href="href(s)"
            @click="follow"
          >
            <AppIcon
              :name="s.origin === 'training' ? 'training' : 'activity'"
              :size="20"
            />
            <div class="activity-session-content">
              <strong>{{ title(s) }}</strong><small
                >{{ weekday(s.day) }} ·
                {{ s.sport === title(s) ? "" : s.sport + " · "
                }}{{ duration(s.durationSeconds)
                }}<template v-if="s.location"> · {{ s.location }}</template
                ><template v-if="timeLabel(s)">
                  · {{ timeLabel(s) }}</template
                ></small
              ><small v-if="s.reviewRequired"
                >Overlapping source records — review required</small
              >
            </div>
            <AppIcon name="right" :size="18" />
          </a>
        </div>
        <button
          v-if="nextOffset !== null"
          class="list-more"
          type="button"
          :disabled="loading"
          @click="load(nextOffset!)"
        >
          Load more
        </button>
      </section>
    </template>
    <PlaceActivityRules
      v-if="placesAllowed"
      :open="placeRulesOpen"
      @close="placeRulesOpen = false"
    />
    <AppSheet
      ref="sheet"
      :open="editor"
      :title="
        annotationsOnly
          ? skiEditor
            ? 'Edit ski activity'
            : 'Edit session effort and notes'
          : editing
            ? 'Edit activity'
            : 'Add activity'
      "
      close-text="Close"
      @close="close"
    >
      <InlineNotice v-if="editError" tone="error">{{ editError }}</InlineNotice>
      <form class="activity-editor" @submit.prevent="save">
        <template v-if="annotationsOnly">
          <template v-if="skiEditor">
            <p class="muted ski-interval-context">
              <template v-if="editing?.intervalSource === 'skiline_graph'">
                Estimated from the lift profile.
              </template>
              <template v-else-if="editing?.intervalSource === 'manual'">
                Manual times retained on sync.
              </template>
              Skiline duration is unchanged. ·
              {{ editing?.timezone ?? accountTimezone }}
            </p>
            <label
              >Start<TimePicker
                v-model="start"
                label="Activity start"
                :disabled="restoreGraphInterval"
            /></label>
            <label
              >End<TimePicker
                v-model="end"
                label="Activity end"
                :disabled="restoreGraphInterval"
            /></label>
            <button
              v-if="editing?.intervalSource === 'manual'"
              type="button"
              :aria-pressed="restoreGraphInterval"
              @click="restoreGraphInterval = !restoreGraphInterval"
            >
              {{
                restoreGraphInterval
                  ? "Keep manual times instead"
                  : "Restore Skiline estimate"
              }}
            </button>
          </template>
          <p v-else class="muted">
            Imported activity data is read-only. Add personal effort or notes.
          </p>
          <label
            >Session effort (optional)<select v-model="rpe">
              <option value="">Not recorded</option>
              <option v-for="v in 11" :key="v" :value="String(v - 1)">
                {{ v - 1 }}/10
              </option>
            </select></label
          >
          <label
            >Notes<textarea v-model="notes" maxlength="4000" rows="3" />
          </label>
          <button class="dashboard-primary" :disabled="saving">
            {{ saving ? "Saving…" : "Save activity" }}
          </button>
        </template>
        <template v-else>
          <div v-if="!editing" class="activity-sport-presets">
            <button
              v-for="name in presets"
              :key="name"
              type="button"
              :aria-pressed="sport === name"
              @click="sport = name"
            >
              {{ name }}
            </button>
          </div>
          <label
            >Sport<input
              v-model="sport"
              list="sport-types"
              required
              maxlength="80"
              placeholder="Choose or enter a sport"
          /></label>
          <datalist id="sport-types">
            <option v-for="name in sports" :key="name">{{ name }}</option>
          </datalist>
          <template v-if="sport.trim()"
            ><label
              >Date<DatePicker v-model="day" label="Activity date" required
            /></label>
            <label
              >Duration (minutes, optional)<input
                v-model="minutes"
                type="number"
                min="1"
                max="1440"
                step="any"
                :disabled="!!start && !!end"
            /></label>
            <div class="app-segmented">
              <button
                v-for="m in [30, 60, 90, 120]"
                :key="m"
                type="button"
                :disabled="!!start && !!end"
                :aria-pressed="minutes === String(m)"
                @click="minutes = String(m)"
              >
                {{ m }}m
              </button>
            </div>
            <label
              >Session effort (optional)<select v-model="rpe">
                <option value="">Not recorded</option>
                <option v-for="v in 11" :key="v" :value="String(v - 1)">
                  {{ v - 1 }}/10
                </option>
              </select></label
            >
            <button
              type="button"
              :aria-expanded="advanced"
              @click="advanced = !advanced"
            >
              Title, time, location and notes
            </button>
            <template v-if="advanced">
              <p v-if="originalInterval" class="muted">
                Existing interval is preserved unless the date or duration
                changes, or a new interval is entered.
              </p>
              <label
                >Start<TimePicker v-model="start" label="Activity start"
              /></label>
              <label
                >End<TimePicker v-model="end" label="Activity end"
              /></label>
              <label
                >Title (optional)<input v-model="name" maxlength="160"
              /></label>
              <label
                >Location<input v-model="location" maxlength="160"
              /></label>
              <label
                >Notes<textarea v-model="notes" maxlength="4000" rows="3" />
              </label>
            </template>
            <button class="dashboard-primary" :disabled="saving">
              {{ saving ? "Saving…" : "Save activity" }}
            </button></template
          >
        </template>
      </form>
    </AppSheet>
  </div>
</template>
<style src="./activity-editor.css"></style>
