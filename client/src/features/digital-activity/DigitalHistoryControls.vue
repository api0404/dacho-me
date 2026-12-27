<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import DateRangePicker from "../../shared/DateRangePicker.vue";
import type { HistoryRange } from "./history-range";
import type { Device } from "./types";

const props = defineProps<{
  range: HistoryRange;
  activeDevices: Device[];
  revokedDevices: Device[];
}>();
const device = defineModel<string>("device", { required: true });
const includeRevoked = defineModel<boolean>("includeRevoked", {
  required: true,
});
const sheet = ref<InstanceType<typeof AppSheet>>();
const open = ref(false),
  error = ref("");
const pending = ref({ from: "", to: "", device: "", includeRevoked: false });
const allDevices = computed(() => [
  ...props.activeDevices,
  ...props.revokedDevices,
]);
const choices = computed(() =>
  pending.value.includeRevoked ? allDevices.value : props.activeDevices,
);
const deviceLabel = computed(() =>
  device.value
    ? (allDevices.value.find((item) => item.id === device.value)?.label ??
      "Device")
    : "",
);
watch(
  () => pending.value.includeRevoked,
  () => {
    if (!choices.value.some((item) => item.id === pending.value.device))
      pending.value.device = "";
  },
);
function openFilters() {
  pending.value = {
    from: props.range.from.value,
    to: props.range.to.value,
    device: device.value,
    includeRevoked: includeRevoked.value,
  };
  error.value = "";
  open.value = true;
}
function apply() {
  const next = pending.value;
  if (!props.range.select(next.from, next.to)) {
    error.value = "Choose a range of at most 31 days.";
    return;
  }
  includeRevoked.value = next.includeRevoked;
  device.value = next.device;
  sheet.value?.dismiss();
  open.value = false;
}
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset digital-history-controls"
  >
    <div class="tracker-date-nav">
      <button
        type="button"
        aria-label="Previous period"
        :disabled="range.period.value === 'custom'"
        @click="range.move(-1)"
      >
        <AppIcon name="back" :size="19" /></button
      ><strong aria-live="polite">{{ range.label.value }}</strong
      ><button
        type="button"
        aria-label="Next period"
        :disabled="range.period.value === 'custom' || !range.canAdvance.value"
        @click="range.move(1)"
      >
        <AppIcon name="right" :size="19" />
      </button>
    </div>
    <div class="tracker-period" role="group" aria-label="History range">
      <button
        v-for="mode in ['day', 'week', 'month'] as const"
        :key="mode"
        type="button"
        :aria-pressed="range.period.value === mode"
        @click="range.choose(mode)"
      >
        {{ mode[0].toUpperCase() + mode.slice(1) }}</button><button
        type="button"
        aria-label="History filters"
        aria-haspopup="dialog"
        :aria-expanded="open"
        @click="openFilters"
      >
        <AppIcon name="filter" :size="19" />
      </button>
    </div>
    <small v-if="device || range.period.value === 'custom' || includeRevoked"
      >Filters:
      {{
        [
          deviceLabel,
          range.period.value === "custom" ? "Custom range" : "",
          includeRevoked ? "Disconnected devices included" : "",
        ]
          .filter(Boolean)
          .join(" · ")
      }}</small
    >
    <AppSheet
      ref="sheet"
      :open="open"
      title="History filters"
      close-text="Cancel"
      @close="open = false"
      ><form class="tracker-form" @submit.prevent="apply">
        <div class="tracker-grid two">
          <DateRangePicker
            v-model:from="pending.from"
            v-model:to="pending.to"
            :max="range.today.value"
            required
          /><label
            >Device<select v-model="pending.device" aria-label="Device">
              <option value="">
                {{ pending.includeRevoked ? "All devices" : "Active devices" }}
              </option>
              <option v-for="d in choices" :key="d.id" :value="d.id">
                {{ d.label }}{{ d.revokedAt ? " (Disconnected)" : "" }}
              </option>
            </select></label
          >
        </div>
        <label v-if="revokedDevices.length" class="tracker-check"
          ><input v-model="pending.includeRevoked" type="checkbox" />Include
          disconnected devices</label
        >
        <p v-if="error" role="alert">{{ error }}</p>
        <button type="submit">Apply filters</button>
      </form></AppSheet
    >
  </section>
</template>

<style scoped src="./digital-page.css"></style>
