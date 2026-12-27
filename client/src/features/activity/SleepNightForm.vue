<script setup lang="ts">
import { computed, ref, watch } from "vue";
import TimePicker from "../../shared/TimePicker.vue";
import WidgetAction from "../home/WidgetAction.vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { sleepLength, sleepQualities, type SleepNight } from "./sleep";

const props = defineProps<{ night: SleepNight }>();
const emit = defineEmits<{ saved: [] }>();
const bedtime = ref(""),
  wake = ref(""),
  quality = ref<number | null>(null),
  edited = ref(false),
  busy = ref(false),
  error = ref("");
// Newer signals update the estimate until the person starts to answer.
watch(
  [() => props.night, () => appUser.value?.id],
  ([night, owner], previous) => {
    const changed =
      !previous[0] || previous[0].day !== night.day || previous[1] !== owner;
    if (edited.value && !changed) return;
    const times = night.confirmed ?? night.estimate;
    bedtime.value = times?.bedtime ?? "";
    wake.value = times?.wake ?? "";
    quality.value = night.confirmed?.quality ?? null;
    edited.value = false;
    error.value = "";
  },
  { immediate: true },
);
const summary = computed(() => {
  const length = sleepLength(bedtime.value, wake.value);
  if (!length)
    return bedtime.value
      ? "Add when you woke up."
      : wake.value
        ? "Add when you went to sleep."
        : "Add both times.";
  return (
    length +
    (props.night.confirmed && !edited.value
      ? " · Confirmed"
      : !props.night.confirmed && !edited.value
        ? " · Estimated"
        : "")
  );
});
function rate(value: number) {
  quality.value = quality.value === value ? null : value;
  edited.value = true;
}
async function save() {
  if (busy.value) return;
  const owner = appUser.value?.id;
  busy.value = true;
  error.value = "";
  try {
    await apiJson("/activity/sleep/nights/" + props.night.day, {
      method: "PUT",
      body: JSON.stringify({
        bedtime: bedtime.value,
        wake: wake.value,
        quality: quality.value,
      }),
    });
    if (owner !== appUser.value?.id) return;
    edited.value = false;
    emit("saved");
  } catch (cause) {
    if (owner === appUser.value?.id)
      error.value =
        cause instanceof Error ? cause.message : "Could not save this night.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="sleep-form" @submit.prevent="save">
    <div class="sleep-fields">
      <div class="sleep-times">
        <label
          >Asleep<TimePicker
            v-model="bedtime"
            label="Asleep"
            required
            :disabled="busy"
            @update:model-value="edited = true"
        /></label>
        <label
          >Awake<TimePicker
            v-model="wake"
            label="Awake"
            required
            :disabled="busy"
            @update:model-value="edited = true"
        /></label>
      </div>
      <fieldset class="sleep-quality" :disabled="busy">
        <legend>
          Quality
          <span>{{ quality ? sleepQualities[quality - 1] : "Optional" }}</span>
        </legend>
        <div class="app-segmented">
          <button
            v-for="(label, index) in sleepQualities"
            :key="label"
            type="button"
            :aria-label="label"
            :aria-pressed="quality === index + 1"
            @click="rate(index + 1)"
          >
            {{ index + 1 }}
          </button>
        </div>
      </fieldset>
    </div>
    <div class="sleep-confirm">
      <p>{{ summary }}</p>
      <WidgetAction
        type="submit"
        primary
        icon="check"
        :disabled="busy || !bedtime || !wake"
        >{{
          night.confirmed ? "Save" : edited ? "Confirm" : "Looks right"
        }}</WidgetAction
      >
    </div>
    <p v-if="error" class="sleep-error" role="alert">{{ error }}</p>
  </form>
</template>

<style scoped>
.sleep-form {
  container-type: inline-size;
  display: block;
  max-width: none;
  min-width: 0;
}
.sleep-fields {
  display: grid;
  gap: 12px 24px;
  margin-block-end: 12px;
}
@container (min-width: 640px) {
  .sleep-fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.sleep-times {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.sleep-times label,
.sleep-quality legend {
  color: var(--muted);
  font-size: 0.82rem;
}
.sleep-times label {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.sleep-times :deep(.date-filter) {
  width: 100%;
  min-width: 0;
}
.sleep-quality {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.sleep-quality legend {
  display: flex;
  justify-content: space-between;
  width: 100%;
  padding: 0 0 4px;
}
.sleep-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}
.sleep-confirm .home-widget-action {
  margin: 0 0 0 auto;
}
.sleep-confirm p,
.sleep-error {
  margin: 0;
  font-size: 0.88rem;
}
.sleep-error {
  color: var(--danger);
}
</style>
