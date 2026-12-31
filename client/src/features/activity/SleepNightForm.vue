<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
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
const length = computed(() => sleepLength(bedtime.value, wake.value));
const missing = computed(() =>
  length.value
    ? ""
    : bedtime.value
      ? "Add when you woke up."
      : wake.value
        ? "Add when you went to sleep."
        : "Add both times.",
);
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
      error.value = errorMessage(cause, "Could not save this night.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="sleep-form" @submit.prevent="save">
    <div class="sleep-summary">
      <p v-if="length" class="sleep-length">{{ length }}</p>
      <p v-else class="sleep-missing">{{ missing }}</p>
      <div class="sleep-times">
        <TimePicker
          v-model="bedtime"
          label="Asleep"
          title="Asleep"
          required
          :disabled="busy"
          @update:model-value="edited = true"
        />
        <span aria-hidden="true">→</span>
        <TimePicker
          v-model="wake"
          label="Awake"
          title="Awake"
          required
          :disabled="busy"
          @update:model-value="edited = true"
        />
      </div>
    </div>
    <div class="sleep-answer">
      <fieldset class="sleep-quality" :disabled="busy">
        <legend class="visually-hidden">Quality, optional</legend>
        <div class="sleep-scale">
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
        <p class="sleep-scale-ends" aria-hidden="true">
          <span>Poor</span
          ><strong v-if="quality">{{ sleepQualities[quality - 1] }}</strong
          ><span>Great</span>
        </p>
      </fieldset>
      <WidgetAction
        type="submit"
        primary
        icon="check"
        class="sleep-confirm"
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
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  max-width: none;
  min-width: 0;
}
.sleep-form p {
  margin: 0;
}
.sleep-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sleep-form .sleep-length {
  color: var(--text);
  font-size: 1.9rem;
  font-weight: 620;
  letter-spacing: -0.03em;
  line-height: 1.15;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.sleep-missing {
  color: var(--muted);
  font-size: 0.92rem;
}
.sleep-times {
  display: flex;
  flex: 1 1 14rem;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  color: var(--muted);
}
.sleep-times :deep(.date-filter) {
  flex: 0 1 6.6rem;
  inline-size: 6.6rem;
  min-width: 0;
}
.sleep-times :deep(.app-icon) {
  display: none;
}
.sleep-times :deep(.date-filter > .date-control-input) {
  padding-inline: 8px;
  text-align: center;
}
.sleep-times :deep(input::-webkit-date-and-time-value) {
  text-align: center;
}
.sleep-answer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.sleep-quality {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.sleep-scale {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.sleep-scale button {
  width: 100%;
  min-width: 0;
  min-height: 40px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
  font: inherit;
  font-size: 0.95rem;
}
.sleep-scale button[aria-pressed="true"] {
  background: var(--accent-surface);
  color: var(--accent);
  font-weight: 600;
}
.sleep-scale-ends {
  display: flex;
  justify-content: space-between;
  margin-top: 5px !important;
  padding-inline: 2px;
  color: var(--muted);
  font-size: 0.78rem;
}
.sleep-scale-ends strong {
  color: var(--text);
  font-weight: 550;
}
.sleep-form .sleep-confirm {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  margin: 0;
  border-radius: 12px;
  font-weight: 600;
}
.sleep-error {
  font-size: 0.88rem;
  color: var(--danger);
}
@container (max-width: 210px) {
  .sleep-times {
    flex-direction: column;
    align-items: stretch;
  }
  .sleep-times > [aria-hidden] {
    display: none;
  }
  .sleep-times :deep(.date-filter) {
    flex: none;
    inline-size: 100%;
  }
  .sleep-scale {
    gap: 4px;
  }
}
@container (min-width: 640px) {
  .sleep-answer {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 24px;
  }
  .sleep-form .sleep-confirm {
    padding-inline: 28px;
  }
}
</style>
