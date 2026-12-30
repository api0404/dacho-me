<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { calendarDay } from "../../shared/calendar";
import DatePicker from "../../shared/DatePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";

type Details = { birthDate: string | null; sex: "male" | "female" | null };
const panel = ref<HTMLElement>();
const saved = ref<Details>();
const birthDate = ref(""),
  sex = ref<"" | "male" | "female">(""),
  busy = ref(false),
  error = ref(""),
  message = ref("");
const changed = computed(
  () =>
    !!saved.value &&
    (birthDate.value !== (saved.value.birthDate ?? "") ||
      sex.value !== (saved.value.sex ?? "")),
);
function apply(details: Details) {
  saved.value = details;
  birthDate.value = details.birthDate ?? "";
  sex.value = details.sex ?? "";
}
async function load() {
  error.value = "";
  try {
    apply(await apiJson<Details>("/account/personal-details"));
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not load personal details.";
  }
}
async function save() {
  busy.value = true;
  error.value = message.value = "";
  try {
    apply(
      await apiJson<Details>("/account/personal-details", {
        method: "PUT",
        body: JSON.stringify({
          birthDate: birthDate.value || null,
          sex: sex.value || null,
        }),
      }),
    );
    message.value = "Personal details saved.";
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not save personal details.";
  } finally {
    busy.value = false;
  }
}
onMounted(async () => {
  await load();
  if (location.hash === "#personal-details") {
    await nextTick();
    panel.value?.scrollIntoView({ block: "start" });
    panel.value?.focus({ preventScroll: true });
  }
});
</script>
<template>
  <section
    id="personal-details"
    ref="panel"
    class="dashboard-panel dashboard-inset"
    aria-labelledby="personal-details-heading"
    tabindex="-1"
  >
    <h2 id="personal-details-heading">Personal details</h2>
    <p class="muted">
      Optional and never shown on your public pages. Nutrition uses them to pick
      nutrient targets for your age and sex.
    </p>
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button v-if="!saved" type="button" @click="load">
        Retry
      </button></InlineNotice
    >
    <LoadingSkeleton
      v-if="!saved && !error"
      layout="form"
      label="Loading personal details…"
    />
    <form v-if="saved" class="tracker-form" @submit.prevent="save">
      <div class="personal-fields">
        <label
          >Date of birth<DatePicker
            v-model="birthDate"
            label="Date of birth"
            autocomplete="bday"
            :max="calendarDay()"
        /></label>
        <label
          >Sex<select v-model="sex">
            <option value="">Not set</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select></label
        >
      </div>
      <button type="submit" :disabled="busy || !changed">
        {{ busy ? "Saving…" : "Save personal details" }}
      </button>
    </form>
    <p v-if="message && !changed" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.personal-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 12px;
}
.personal-fields :is(label, select) {
  min-inline-size: 0;
  inline-size: 100%;
}
.personal-fields select {
  min-block-size: var(--toolbar-control-height, 44px);
}
@media (max-width: 340px) {
  .personal-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
