<script setup lang="ts">
import { computed } from "vue";
import WidgetCard from "../home/WidgetCard.vue";
import WidgetState from "../home/WidgetState.vue";
import WidgetAction from "../home/WidgetAction.vue";
import { formatDate } from "../../shared/format";
import { settingsUrl } from "../../shared/settings";
import SleepNightForm from "./SleepNightForm.vue";
import type { SleepOverview } from "./sleep";

const props = defineProps<{
  day: string;
  sleep?: SleepOverview;
  loading?: boolean;
  error?: string;
}>();
defineEmits<{ saved: []; retry: [] }>();
const night = computed(() =>
  props.sleep?.nights.find((item) => item.day === props.day),
);
const context = computed(
  () =>
    (props.day === props.sleep?.day ? "Last night" : formatDate(props.day)) +
    (!night.value
      ? ""
      : night.value.confirmed
        ? " · confirmed"
        : night.value.estimate
          ? " · estimated"
          : ""),
);
</script>

<template>
  <WidgetCard
    title="Sleep"
    icon="sleep"
    href="/training#sleep"
    :context="context"
    :aria-busy="loading || undefined"
    :refresh-error="sleep && error ? error : undefined"
    @retry="$emit('retry')"
  >
    <SleepNightForm v-if="night" :night="night" @saved="$emit('saved')" />
    <WidgetState
      v-else-if="error"
      title="Unable to refresh"
      :description="error"
      icon="warning"
      action="Retry"
      @action="$emit('retry')"
    />
    <WidgetState v-else-if="!sleep" title="Loading…" icon="loading" />
    <template v-else>
      <p class="widget-empty">
        {{
          sleep.lastSignal
            ? "No sleep times for this night."
            : "Your iPhone can record when you last used it at night and first used it in the morning."
        }}
      </p>
      <WidgetAction :href="settingsUrl('sleep')" trailing-icon="right"
        >Sleep settings</WidgetAction
      >
    </template>
  </WidgetCard>
</template>
