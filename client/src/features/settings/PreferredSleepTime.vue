<script setup lang="ts">
import TimePicker from "../../shared/TimePicker.vue";
import { nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";

type Preference = { bedtime: string | null };
const panel = ref<HTMLElement>();
const saved = ref("");
const bedtime = ref("");
const loaded = ref(false);
const busy = ref(false);
const error = ref("");
const message = ref("");

function apply(preference: Preference) {
  saved.value = preference.bedtime ?? "";
  bedtime.value = saved.value;
}

async function load() {
  error.value = "";
  try {
    apply(await apiJson<Preference>("/training/occupancy"));
    loaded.value = true;
  } catch {
    error.value = "Could not load bedtime.";
  }
}

async function save(value: string) {
  busy.value = true;
  error.value = message.value = "";
  try {
    apply(
      await apiJson<Preference>("/training/occupancy/bedtime", {
        method: "PUT",
        body: JSON.stringify({ bedtime: value || null }),
      }),
    );
    message.value = value ? "Bedtime saved." : "Bedtime cleared.";
  } catch {
    error.value = "Could not save bedtime.";
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  await load();
  if (["#bedtime", "#training-times"].includes(location.hash)) {
    await nextTick();
    panel.value?.scrollIntoView({ block: "start" });
    panel.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <section
    id="bedtime"
    ref="panel"
    class="dashboard-panel dashboard-inset bedtime-settings"
    aria-labelledby="bedtime-heading"
    tabindex="-1"
  >
    <h2 id="bedtime-heading">Preferred sleep time</h2>
    <InlineNotice v-if="error" tone="error">
      {{ error }}
      <button v-if="!loaded" type="button" @click="load">Retry</button>
    </InlineNotice>
    <LoadingSkeleton v-if="!loaded && !error" label="Loading bedtime…" />
    <form v-if="loaded" @submit.prevent="save(bedtime)">
      <p class="muted">
        Gym suggestions leave room for an hour of training and 30 minutes before
        bed. Times are local to the gym.
      </p>
      <label>Bedtime<TimePicker v-model="bedtime" :disabled="busy" /></label>
      <div class="bedtime-actions">
        <button
          type="submit"
          class="dashboard-primary"
          :disabled="busy || bedtime === saved"
        >
          Save bedtime
        </button>
        <button v-if="saved" type="button" :disabled="busy" @click="save('')">
          Clear
        </button>
      </div>
      <InlineNotice v-if="message">{{ message }}</InlineNotice>
    </form>
  </section>
</template>

<style scoped>
.bedtime-settings {
  scroll-margin-block-start: 72px;
}
.bedtime-settings form {
  display: grid;
  gap: 10px;
}
.bedtime-settings form p {
  margin: 0;
}
.bedtime-settings label {
  display: grid;
  gap: 4px;
  max-inline-size: 12rem;
}
.bedtime-settings input {
  min-inline-size: 0;
  inline-size: 100%;
}
.bedtime-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
</style>
