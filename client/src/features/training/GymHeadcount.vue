<script setup lang="ts">
import { useId } from "vue";
import WidgetCard from "../home/WidgetCard.vue";
import WidgetAction from "../home/WidgetAction.vue";
const formId = useId();
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";

const props = defineProps<{ studioId: number; zoneId: string }>();
type Saved = { people: number; observedAt: string };
const people = ref<number | string>("");
const saved = ref<Saved | null>(null);
const busy = ref(false);
const error = ref("");
const pending = ref<{
  requestId: string;
  studioId: number;
  zoneId: string;
  people: number;
} | null>(null);
const count = computed(() => Number(people.value));
const valid = computed(
  () =>
    Number.isInteger(count.value) && count.value >= 1 && count.value <= 10000,
);
function step(delta: number) {
  people.value = Math.max(
    1,
    Math.min(10000, (valid.value ? count.value : 0) + delta),
  );
}
watch(
  () => [props.studioId, props.zoneId],
  () => {
    people.value = "";
    saved.value = null;
    pending.value = null;
    error.value = "";
  },
);
async function save() {
  if (!valid.value || busy.value) return;
  if (
    !pending.value ||
    pending.value.people !== count.value ||
    pending.value.studioId !== props.studioId ||
    pending.value.zoneId !== props.zoneId
  ) {
    pending.value = {
      requestId: crypto.randomUUID(),
      studioId: props.studioId,
      zoneId: props.zoneId,
      people: count.value,
    };
  }
  const request = pending.value;
  busy.value = true;
  error.value = "";
  try {
    const result = await apiJson<Saved>("/training/occupancy/headcounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    if (
      request.studioId === props.studioId &&
      request.zoneId === props.zoneId
    ) {
      saved.value = result;
      people.value = "";
      pending.value = null;
    }
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not save observation.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <WidgetCard
    title="Gym Observation"
    icon="gymObservation"
    class="gym-headcount"
  >
    <p class="home-note">How many people are here? Include yourself.</p>
    <form :id="formId" class="headcount-form" @submit.prevent="save">
      <div class="headcount-stepper">
        <button
          type="button"
          aria-label="One fewer person"
          :disabled="busy || !valid || count <= 1"
          @click="step(-1)"
        >
          <AppIcon name="minus" />
        </button>
        <input
          v-model="people"
          type="number"
          inputmode="numeric"
          min="1"
          max="10000"
          step="1"
          placeholder="—"
          aria-label="Observed people"
          required
          :disabled="busy"
        />
        <button
          type="button"
          aria-label="One more person"
          :disabled="busy || count >= 10000"
          @click="step(1)"
        >
          <AppIcon name="add" />
        </button>
      </div>
    </form>
    <p v-if="saved" class="home-note" role="status">
      Saved {{ saved.people }} people ·
      {{
        new Date(saved.observedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      }}
    </p>
    <p v-if="error" class="home-note" role="alert">{{ error }}</p>
    <template #footer
      ><WidgetAction
        primary
        type="submit"
        :form="formId"
        :disabled="busy || !valid"
        >{{ busy ? "Saving…" : "Save observation" }}</WidgetAction
      ></template
    >
  </WidgetCard>
</template>

<style scoped>
.headcount-form {
  display: grid;
  gap: 10px;
}
.headcount-stepper {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  gap: 8px;
  align-items: center;
}
.headcount-stepper button {
  min-height: 44px;
  display: grid;
  place-items: center;
}
.headcount-stepper input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  text-align: center;
  font-size: 1.5rem;
  font-variant-numeric: tabular-nums;
}
</style>
