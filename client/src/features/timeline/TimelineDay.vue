<script setup lang="ts">
import { formatDuration, formatWeight } from "../../shared/format";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { navigate } from "../../shared/navigation";
import TimelineEventRow from "./TimelineEventRow.vue";
import {
  labels,
  organizeDay,
  timeBounds,
  type Day,
  type Source,
  type TimelineEvent,
} from "./model";

const props = defineProps<{
  day: Day;
  timezone: string;
  sources: Source[];
  hidden: Source[];
  owner: string;
  title: string;
}>();
const emit = defineEmits<{ restoreSources: [sources: Source[]] }>();
const batch = 80;
const timedLimit = ref(batch);
const untimedLimit = ref(batch);
const expanded = ref<string>();
const clockFormat = computed(
  () =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: props.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
);
const hourFormat = computed(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: props.timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }),
);
const clock = (at: string) => clockFormat.value.format(new Date(at));
const model = computed(() =>
  organizeDay(
    props.day.events.filter((event) => props.sources.includes(event.source)),
  ),
);
const timedPositions = computed(
  () => new Map(model.value.timed.map((event, index) => [event.id, index])),
);
const visibleSections = computed(() =>
  model.value.sections
    .filter(
      ({ event }) =>
        (timedPositions.value.get(event.id) ?? Infinity) < timedLimit.value,
    )
    .map(({ event, related }) => ({
      event,
      related: related.filter(
        (item) =>
          (timedPositions.value.get(item.id) ?? Infinity) < timedLimit.value,
      ),
    })),
);
const periods = [
  { hour: 0, label: "Overnight" },
  { hour: 6, label: "Morning" },
  { hour: 12, label: "Afternoon" },
  { hour: 18, label: "Evening" },
];
const jumps = computed(() => {
  const firstInPeriod = new Map<number, string>();
  const periodOf = (event: TimelineEvent) =>
    Math.floor(Number(hourFormat.value.format(timeBounds(event)!.start)) / 6) *
    6;
  for (const { event, related } of model.value.sections) {
    // A visit that began in an earlier period than its newest record is not where that period starts.
    const rows =
      related[0] && periodOf(related[0]) !== periodOf(event)
        ? [...related, event]
        : [event, ...related];
    for (const row of rows)
      if (!firstInPeriod.has(periodOf(row)))
        firstInPeriod.set(periodOf(row), row.id);
  }
  return periods.map((period) => ({
    ...period,
    target: firstInPeriod.get(period.hour),
  }));
});
const summary = computed(() => {
  const fields = [
    {
      source: "sleep",
      label: "Sleep",
      key: "sleepSeconds",
      format: formatDuration,
    },
    {
      source: "digital",
      label: "Computer activity",
      key: "estimatedSeconds",
      format: formatDuration,
    },
    {
      source: "nutrition",
      label: "Energy logged",
      key: "kcal",
      format: (value: number) => Math.round(value).toLocaleString() + " kcal",
    },
    {
      source: "activity",
      label: "Timed activity",
      key: "elapsedSeconds",
      format: formatDuration,
    },
    {
      source: "body",
      label: "Weight",
      key: "kg",
      format: (value: number) => formatWeight(value) + " kg",
    },
  ] as const;
  return fields.flatMap((field) => {
    const value = props.day.summaries[field.source]?.[field.key];
    if (value == null || !props.sources.includes(field.source)) return [];
    const target =
      model.value.timed.find((event) => event.source === field.source)?.id ??
      model.value.untimed.find((event) => event.source === field.source)?.id;
    return [{ ...field, value: field.format(value), target }];
  });
});
const knownTime = computed(() =>
  props.sources.includes("places")
    ? props.day.summaries.places?.trackedSeconds
    : undefined,
);
const partialSources = computed(() =>
  props.sources.filter((source) => props.day.coverage?.[source] === "partial"),
);
const eventId = (id: string) => "timeline-event-" + id;

async function jumpTo(id: string) {
  const index = timedPositions.value.get(id);
  if (index !== undefined)
    timedLimit.value = Math.max(
      timedLimit.value,
      Math.ceil((index + 1) / batch) * batch,
    );
  else
    untimedLimit.value = Math.max(
      untimedLimit.value,
      model.value.untimed.findIndex((event) => event.id === id) + 1,
    );
  await nextTick();
  const row = document.getElementById(eventId(id));
  row?.querySelector("button")?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: "start" });
}

function toggle(id: string) {
  expanded.value = expanded.value === id ? undefined : id;
}

function openSource(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  history.replaceState(
    {
      ...history.state,
      timelineReturn: {
        day: props.day.day,
        owner: props.owner,
        scroll: window.scrollY,
        expanded: expanded.value,
        timedLimit: timedLimit.value,
        untimedLimit: untimedLimit.value,
        hidden: [...props.hidden],
      },
    },
    "",
  );
  navigate((event.currentTarget as HTMLAnchorElement).href);
}

onMounted(async () => {
  const saved = history.state?.timelineReturn;
  if (saved?.day !== props.day.day || saved.owner !== props.owner) return;
  const returnUrl = location.href;
  emit("restoreSources", saved.hidden);
  expanded.value = saved.expanded;
  timedLimit.value = saved.timedLimit;
  untimedLimit.value = saved.untimedLimit;
  await nextTick();
  // The shared navigation restores scroll on the next frame, before the day may be ready.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (unmounted || location.href !== returnUrl) return;
      document
        .getElementById(eventId(saved.expanded))
        ?.querySelector("a")
        ?.focus({ preventScroll: true });
      restoreScroll(saved.scroll, returnUrl);
    }),
  );
});

let unmounted = false;
let stopRestore: (() => void) | undefined;
onBeforeUnmount(() => {
  unmounted = true;
  stopRestore?.();
});

/** Keep the saved position until the page is tall enough or the user takes over. */
function restoreScroll(top: number, url: string) {
  const reached = () => {
    window.scrollTo({ top, behavior: "instant" });
    return document.documentElement.scrollHeight - innerHeight >= top;
  };
  if (reached()) return;
  const events = ["pointerdown", "touchstart", "wheel", "keydown"] as const;
  const stop = () => {
    observer.disconnect();
    clearTimeout(timeout);
    for (const event of events) window.removeEventListener(event, stop);
    stopRestore = undefined;
  };
  const observer = new ResizeObserver(() => {
    if (location.href !== url || reached()) stop();
  });
  const timeout = setTimeout(stop, 5_000);
  stopRestore = stop;
  for (const event of events)
    window.addEventListener(event, stop, { passive: true });
  observer.observe(document.body);
}
</script>

<template>
  <section
    class="dashboard-panel dashboard-inset timeline-day"
    aria-label="Day history"
  >
    <header class="timeline-day-heading">
      <h2>{{ title }}</h2>
      <div
        v-if="summary.length"
        class="timeline-day-summary"
        aria-label="Daily summary"
      >
        <component
          :is="item.target ? 'button' : 'span'"
          v-for="item in summary"
          :key="item.source"
          :type="item.target ? 'button' : undefined"
          :data-source="item.source"
          @click="item.target && jumpTo(item.target)"
        >
          <strong>{{ item.value }}</strong>
          <small>{{ item.label }}</small>
        </component>
      </div>
    </header>

    <nav
      v-if="model.timed.length"
      class="timeline-jumps"
      aria-label="Jump to time"
    >
      <button
        v-for="jump in jumps"
        :key="jump.hour"
        type="button"
        :disabled="!jump.target"
        @click="jump.target && jumpTo(jump.target)"
      >
        <small>{{ String(jump.hour).padStart(2, "0") }}:00</small>
        {{ jump.label }}
      </button>
    </nav>

    <p v-if="!model.timed.length" class="muted timeline-empty">
      {{
        day.future
          ? "This day is in the future."
          : "No timed entries for the selected sources."
      }}
    </p>
    <ol v-else class="timeline-feed">
      <li
        v-for="{ event, related } in visibleSections"
        :key="event.id"
        :class="{
          'timeline-visit': event.source === 'places' && event.kind === 'known',
          'timeline-trip':
            event.source === 'places' && event.kind === 'movement',
        }"
        :style="{ '--visit-color': event.color }"
      >
        <TimelineEventRow
          :id="eventId(event.id)"
          :event="event"
          :clock="clock"
          :expanded="expanded === event.id"
          @toggle="toggle(event.id)"
          @open-source="openSource"
        />
        <ol v-if="related.length" class="timeline-related">
          <li v-for="item in related" :key="item.id">
            <TimelineEventRow
              :id="eventId(item.id)"
              :event="item"
              :clock="clock"
              :expanded="expanded === item.id"
              @toggle="toggle(item.id)"
              @open-source="openSource"
            />
          </li>
        </ol>
      </li>
    </ol>
    <button
      v-if="model.timed.length > timedLimit"
      type="button"
      class="timeline-more"
      @click="timedLimit += batch"
    >
      Show more entries ({{ model.timed.length - timedLimit }} remaining)
    </button>

    <section v-if="model.untimed.length" class="timeline-untimed">
      <h3>Without recorded time</h3>
      <ul class="timeline-feed">
        <li
          v-for="event in model.untimed.slice(0, untimedLimit)"
          :key="event.id"
        >
          <TimelineEventRow
            :id="eventId(event.id)"
            :event="event"
            :clock="clock"
            :expanded="expanded === event.id"
            @toggle="toggle(event.id)"
            @open-source="openSource"
          />
        </li>
      </ul>
      <button
        v-if="model.untimed.length > untimedLimit"
        type="button"
        class="timeline-more"
        @click="untimedLimit += batch"
      >
        Show more entries ({{ model.untimed.length - untimedLimit }} remaining)
      </button>
    </section>

    <details class="timeline-coverage">
      <summary>Data coverage</summary>
      <div>
        <p v-if="knownTime != null">
          {{ formatDuration(knownTime) }} in known places.
        </p>
        <p v-if="partialSources.length">
          Partial records:
          {{ partialSources.map((source) => labels[source]).join(", ") }}.
        </p>
        <p>
          Times use {{ timezone }}. Entries grouped under a visit overlap it in
          time. Periods without records can have missing data.
        </p>
      </div>
    </details>
  </section>
</template>
