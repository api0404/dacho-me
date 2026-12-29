<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { ApiError, apiJson } from "../../shared/api";
import { calendarDay } from "../../shared/calendar";
import { formatDate, formatWeight } from "../../shared/format";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import { confirmBooking, pendingBooking } from "../../shared/pendingBooking";
import {
  latestWeight,
  unusualWeight,
  weightChange,
} from "../weight/log-weight";
import type { Measurement } from "../weight/model";
import { undoEntry } from "./undo";

// Created anew for every weight, so nothing has to be reset.
const props = defineProps<{ kg: number }>();
const emit = defineEmits<{ back: []; close: []; logged: [] }>();

const button = ref<HTMLButtonElement>();
const check = ref<HTMLInputElement>();
const day = calendarDay();
const label = formatWeight(props.kg) + " kg";
const last = ref<Measurement>();
const comparison = ref<"loading" | "done" | "failed">("loading");
const accepted = ref(false);
const busy = ref(false);
const error = ref("");

const warning = computed(() =>
  comparison.value === "loading"
    ? undefined
    : comparison.value === "failed"
      ? "Your last weight could not be loaded for comparison."
      : unusualWeight(props.kg, last.value),
);
const ready = computed(
  () => comparison.value !== "loading" && (!warning.value || accepted.value),
);

onMounted(async () => {
  button.value?.focus({ preventScroll: true });
  try {
    const result = await apiJson<{ measurements: Measurement[] }>(
      "/weight/measurements",
    );
    last.value = latestWeight(result.measurements);
    comparison.value = "done";
  } catch {
    comparison.value = "failed";
  }
});

async function log() {
  const owner = appUser.value?.id;
  if (busy.value || !owner || comparison.value === "loading") return;
  if (!ready.value) {
    await nextTick();
    check.value?.focus();
    return;
  }
  // Without a time the server uses the current one.
  const values = { kg: props.kg, day, time: "" };
  busy.value = true;
  error.value = "";
  try {
    // The same booking ID for every retry, so a lost answer cannot log twice.
    const booking = await pendingBooking("weight", values, owner);
    const entry = await apiJson<Measurement>("/weight/measurements", {
      method: "POST",
      body: JSON.stringify({ ...values, booking: booking.id }),
    });
    if (!entry?.id || !Number.isFinite(entry.kg))
      throw new Error("The save could not be confirmed.");
    await confirmBooking(booking);
    if (appUser.value?.id !== owner) return;
    toast("Logged " + label + ".", "neutral", {
      label: "Undo",
      run: () => undoEntry("/weight/measurements", entry, label),
    });
    emit("logged");
  } catch (cause) {
    error.value =
      (cause instanceof ApiError
        ? cause.message
        : "Could not confirm the save.") +
      " Trying again will not log it twice.";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <form
    class="palette-panel palette-log palette-weight"
    aria-label="Log weight"
    :aria-busy="busy || undefined"
    @submit.prevent="log"
    @keydown.enter="(event) => event.repeat && event.preventDefault()"
  >
    <header class="palette-log-heading">
      <button type="button" aria-label="Back to search" @click="emit('back')">
        <AppIcon name="back" :size="22" />
      </button>
      <h2>Log weight</h2>
      <button type="button" aria-label="Close search" @click="emit('close')">
        <AppIcon name="close" :size="20" />
      </button>
    </header>
    <section class="palette-review" aria-label="Review">
      <p class="palette-summary" role="status">
        <strong>{{ label }}</strong><strong>{{ formatDate(day) }}, now</strong
        ><span>{{
          comparison === "loading"
            ? "Comparing with your last weight…"
            : last
              ? weightChange(kg, last)
              : comparison === "done"
                ? "Your first weight"
                : ""
        }}</span>
      </p>
      <label v-if="warning" class="palette-warning"
        ><input ref="check" v-model="accepted" type="checkbox" /><span
          >{{ warning }} Yes, {{ label }} is right.</span
        ></label
      >
      <p v-if="error" class="palette-error" role="alert">{{ error }}</p>
      <!-- Not disabled, so it keeps the focus while the last weight loads. -->
      <button
        ref="button"
        type="submit"
        class="dashboard-primary"
        :aria-disabled="!ready || busy"
      >
        {{ busy ? "Logging…" : (error ? "Try again: " : "Log ") + label }}
      </button>
    </section>
  </form>
</template>
