<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import {
  carryText,
  clock,
  daySummary,
  dayTitle,
  entryFor,
  evidenceText,
  likelyEvidence,
  legLabel,
  type DayItem,
  type PlaceDay,
  type PlaceDays,
} from "./day-history";
import { duration, stampLabel, type Device, type Zone } from "./model";

const props = defineProps<{
  history: PlaceDays;
  zones: Zone[];
  devices: Device[];
  /** One day whose heading, totals and bar the page already shows. */
  single?: boolean;
  /** When the page's data was read, for time since the last update. */
  end: number;
}>();
const zoneFor = (id?: string) => props.zones.find((zone) => zone.id === id);
const wording = computed(() => ({
  timezone: props.history.timezone,
  zone: (id: string) => ({
    name: zoneFor(id)?.name ?? "Unknown zone",
    category: zoneFor(id)?.category ?? "Other",
  }),
}));
const days = computed(() =>
  props.history.days.map((day) => ({
    day,
    title: dayTitle(day.day, props.history.today),
    summary: daySummary(day),
    carry: carryText(day, wording.value),
    entries: day.items.map((item) => ({
      item,
      key: `${item.kind}:${item.start}`,
      ...entryFor(item, day, wording.value),
    })),
  })),
);
const time = (value: number) => clock(value, wording.value);
const stamp = (value: number) => stampLabel(value, props.history.timezone);

const expanded = ref<string>();
watch(
  () => props.history.days[0],
  () => {
    expanded.value = undefined;
  },
);
const deviceName = (id: string) =>
  props.devices.find((device) => device.id === id)?.name ?? "Device";
const sameDay = (item: DayItem) =>
  props.history.days.some(
    ({ start, end }) => item.start >= start && item.end < end,
  );
function details(item: DayItem) {
  if (item.kind === "visit") {
    const pending = item.open ? props.end - item.end : 0;
    return [
      sameDay(item)
        ? time(item.start) + " – " + time(item.end)
        : stamp(item.start) + " – " + stamp(item.end),
      (item.method === "confirmed"
        ? "Arrival and departure recorded"
        : "Estimated from received locations") +
        " · " +
        deviceName(item.deviceId),
      item.reconstructed
        ? duration(item.reconstructed) +
          " without new locations, assumed to be here"
        : "",
      pending >= 60_000
        ? duration(pending) +
          " unconfirmed since last update; not included in time at places."
        : "",
    ].filter(Boolean);
  }
  const range = time(item.start) + " – " + time(item.end);
  if (item.kind === "likely")
    return [
      sameDay(item) ? range : stamp(item.start) + " – " + stamp(item.end),
      likelyEvidence(item),
    ];
  if (item.kind === "stop")
    return [range, "You stayed near one spot outside your saved places."];
  if (item.kind === "unclear") return [range, evidenceText(item)];
  return [
    range,
    ...(item.legs.length
      ? []
      : ["No locations on the way, only departure and arrival."]),
    ...(item.approximate
      ? ["Parts of the route were filled in between recorded locations."]
      : []),
  ];
}

const hour = 60 * 60_000;
/** Six-hour marks; days with a clock change are an hour shorter or longer. */
function hours(day: PlaceDay) {
  const shift = (day.end - day.start - 24 * hour) / hour;
  return [0, 6, 12, 18, 24].map((label) => ({
    label,
    at: label ? ((label + shift) * hour * 100) / (day.end - day.start) : 0,
  }));
}
const barLabel = {
  place: "",
  stop: "Unnamed place",
  travel: "Travel",
  unclear: "Unclear",
  pending: "Not confirmed yet",
  likely: "",
};
function segments(day: PlaceDay) {
  const span = day.end - day.start;
  return day.bar.map((segment) => ({
    ...segment,
    title:
      (segment.type === "likely" ? "Probably at " : "") +
      (barLabel[segment.type] || zoneFor(segment.zoneId)?.name) +
      ` · ${time(segment.start)} – ${time(segment.end)}`,
    style: {
      left: ((segment.start - day.start) * 100) / span + "%",
      width: `max(1px, calc(${((segment.end - segment.start) * 100) / span}% - 1px))`,
      "--places-zone": zoneFor(segment.zoneId)?.color,
    },
  }));
}
</script>

<template>
  <article
    v-for="{ day, title, summary, carry, entries } in days"
    :key="day.day"
    class="places-day"
    :class="{
      'places-section places-panel dashboard-panel dashboard-inset': !single,
    }"
    :aria-label="title"
  >
    <header v-if="!single" class="places-day-header">
      <h3>{{ title }}</h3>
      <p>{{ summary }}</p>
      <template v-if="day.bar.length">
        <div
          class="places-day-bar"
          role="img"
          :aria-label="'24-hour overview: ' + summary"
        >
          <i
            v-for="segment in segments(day)"
            :key="segment.start"
            :class="'places-day-' + segment.type"
            :style="segment.style"
            :title="segment.title"
          />
        </div>
        <div class="places-day-scale" aria-hidden="true">
          <span
            v-for="mark in hours(day)"
            :key="mark.label"
            :style="{ left: mark.at + '%' }"
            >{{ mark.label }}</span
          >
        </div>
      </template>
    </header>
    <ol class="places-day-list">
      <li
        v-for="entry in entries"
        :key="entry.key"
        :class="[
          'places-day-' + entry.layout,
          { 'places-day-gap': entry.item.kind === 'unclear' },
          { 'places-day-weak': entry.item.kind === 'likely' },
        ]"
      >
        <template v-if="entry.layout === 'connection'">
          <span class="places-day-line" />
          <small
            :title="time(entry.item.start) + ' – ' + time(entry.item.end)"
            >{{ entry.text }}</small
          >
        </template>
        <template v-else>
          <button
            type="button"
            :aria-expanded="expanded === entry.key"
            @click="expanded = expanded === entry.key ? undefined : entry.key"
          >
            <time :datetime="new Date(entry.item.start).toISOString()">{{
              time(entry.item.start)
            }}</time>
            <span
              v-if="entry.item.kind === 'unclear'"
              class="places-day-line"
            />
            <AppIcon
              v-else
              :name="
                entry.item.kind === 'visit' || entry.item.kind === 'likely'
                  ? (zoneFor(entry.item.zoneId)?.icon ?? 'pin')
                  : entry.item.kind === 'stop'
                    ? 'pin'
                    : 'route'
              "
              :size="19"
              :style="{
                color:
                  entry.item.kind === 'visit' || entry.item.kind === 'likely'
                    ? zoneFor(entry.item.zoneId)?.color
                    : undefined,
              }"
            />
            <span class="places-day-label">
              <strong>{{ entry.title }}</strong>
              <small v-if="entry.text">{{ entry.text }}</small>
            </span>
            <AppIcon name="right" :size="16" class="places-chevron" />
          </button>
          <div v-if="expanded === entry.key" class="places-day-details">
            <small v-for="line in details(entry.item)" :key="line">{{
              line
            }}</small>
            <ul v-if="entry.item.kind === 'travel' && entry.item.legs.length">
              <li v-for="leg in entry.item.legs" :key="leg.start">
                <time>{{ time(leg.start) }}</time>
                <span
                  >{{ legLabel(leg) }} · {{ duration(leg.end - leg.start)
                  }}{{ leg.reconstructed ? ", filled in" : "" }}</span
                >
              </li>
            </ul>
          </div>
        </template>
      </li>
      <li v-if="carry && !entries.length" class="places-day-only">
        <span>{{ carry }}</span>
      </li>
      <li v-else-if="carry" class="places-day-connection places-day-carry">
        <span class="places-day-line" />
        <small>{{ carry }}</small>
      </li>
    </ol>
  </article>
</template>
