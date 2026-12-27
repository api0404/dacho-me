<script setup lang="ts">
import { computed } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { formatDuration, formatWeight } from "../../shared/format";
import { sleepQualities } from "../activity/sleep";
import { labels, sourceIcons, type TimelineEvent } from "./model";

const props = defineProps<{
  event: TimelineEvent;
  clock: (value: string) => string;
  expanded: boolean;
}>();
const emit = defineEmits<{ toggle: []; openSource: [event: MouseEvent] }>();
const timeLabel = computed(() => {
  const { time } = props.event;
  if (time.kind === "date") return "";
  if (time.kind === "interval") {
    const start = props.clock(time.start);
    const end = props.clock(time.end);
    return start === end &&
      Date.parse(time.end) - Date.parse(time.start) < 60_000
      ? start
      : start + "–" + end;
  }
  const qualifier =
    time.basis === "created"
      ? " · Logged"
      : time.boundary === "start"
        ? " · Started"
        : time.boundary === "end"
          ? " · Ended"
          : "";
  return props.clock(time.at) + qualifier;
});
const evidence = computed(
  () =>
    ({
      estimated: "Estimated",
      reconstructed: "Reconstructed",
      unknown: "Uncertain",
    })[props.event.evidence as "estimated" | "reconstructed" | "unknown"] ?? "",
);
const subtitle = computed(() => {
  const event = props.event;
  if (event.source === "digital" && event.metrics.estimatedSeconds != null)
    return [
      formatDuration(event.metrics.estimatedSeconds) + " active",
      evidence.value,
    ]
      .filter(Boolean)
      .join(" · ");
  if (event.source === "places" && event.time.kind === "interval") {
    const seconds =
      (Date.parse(event.time.end) - Date.parse(event.time.start)) / 1000;
    return [formatDuration(seconds), evidence.value]
      .filter(Boolean)
      .join(" · ");
  }
  if (event.source === "sleep")
    return [
      // The row can be cut at midnight, so name the length of the whole night.
      formatDuration(event.metrics.sleepSeconds) + " in total",
      evidence.value || sleepQualities[(event.metrics.quality ?? 0) - 1],
    ]
      .filter(Boolean)
      .join(" · ");
  if (event.source === "body" && event.metrics.kg != null)
    return formatWeight(event.metrics.kg) + " kg";
  if (event.source === "nutrition")
    return [
      event.detail,
      event.metrics.kcal == null
        ? ""
        : Math.round(event.metrics.kcal).toLocaleString() + " kcal",
    ]
      .filter(Boolean)
      .join(" · ");
  return [event.detail, evidence.value].filter(Boolean).join(" · ");
});
const fields = [
  ["durationSeconds", "Recorded duration", "time"],
  ["activeSeconds", "Observed activity", "time"],
  ["estimatedSeconds", "Estimated activity", "time"],
  ["windowSeconds", "Window duration", "time"],
  ["gapSeconds", "Uncounted gaps", "time"],
  ["reconstructedSeconds", "Reconstructed time", "time"],
  ["kcal", "Energy", "kcal"],
  ["protein", "Protein", "g"],
  ["carbs", "Carbohydrates", "g"],
  ["fat", "Fat", "g"],
] as const;
const metrics = computed(() =>
  fields.flatMap(([key, label, unit]) => {
    const value = props.event.metrics[key];
    if (value == null || (key === "reconstructedSeconds" && value === 0))
      return [];
    return [
      {
        label,
        value:
          unit === "time"
            ? formatDuration(value)
            : value.toLocaleString() + " " + unit,
      },
    ];
  }),
);
</script>

<template>
  <div class="timeline-event" :data-source="event.source">
    <button
      type="button"
      class="timeline-event-button"
      :aria-expanded="expanded"
      :aria-controls="expanded ? 'timeline-details-' + event.id : undefined"
      @click="emit('toggle')"
    >
      <span class="timeline-event-time muted">{{ timeLabel }}</span>
      <AppIcon
        :name="
          event.source === 'places' && event.kind === 'movement'
            ? 'car'
            : sourceIcons[event.source]
        "
        :size="17"
      />
      <span class="timeline-event-text">
        <strong>{{ event.title }}</strong>
        <small v-if="subtitle" class="muted">{{ subtitle }}</small>
      </span>
      <span class="timeline-event-indicator" aria-hidden="true">{{
        expanded ? "−" : "+"
      }}</span>
    </button>
    <div
      v-if="expanded"
      :id="'timeline-details-' + event.id"
      class="timeline-event-detail"
    >
      <p
        v-if="event.time.kind === 'instant' && event.time.basis === 'created'"
        class="timeline-detail-note muted"
      >
        {{
          event.source === "nutrition"
            ? "Food logging time. Edit the entry to add when you ate."
            : "Time this entry was written."
        }}
      </p>
      <p
        v-if="event.source === 'digital' && event.detail"
        class="timeline-detail-note muted"
      >
        {{ event.detail }}
      </p>
      <dl v-if="metrics.length" class="timeline-detail-metrics">
        <div v-for="metric in metrics" :key="metric.label">
          <dt class="muted">{{ metric.label }}</dt>
          <dd>{{ metric.value }}</dd>
        </div>
      </dl>
      <a
        class="timeline-source-link"
        :href="event.href"
        data-app-navigation="ignore"
        @click="emit('openSource', $event)"
      >
        Open in {{ labels[event.source] }} <span aria-hidden="true">→</span>
      </a>
    </div>
  </div>
</template>
