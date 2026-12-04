<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";

type TrainingBlock = { weekday: string; start: string; end: string };
type Preferences = { trainingBlocks: TrainingBlock[]; studio: { name: string } | null };
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const panel = ref<HTMLElement>();
const settings = ref<Preferences>();
const draft = ref<TrainingBlock[]>([]);
const busy = ref(false);
const loaded = ref(false);
const error = ref("");
const message = ref("");
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(settings.value?.trainingBlocks ?? []));

function update(preferences: Preferences) {
  settings.value = preferences;
  draft.value = (preferences.trainingBlocks ?? []).map(block => ({ ...block }));
}

async function load() {
  error.value = "";
  try { update(await apiJson<Preferences>("/training/occupancy")); }
  catch { error.value = "Could not load your training times."; }
  finally { loaded.value = true; }
}

async function save() {
  message.value = "";
  if (draft.value.some(block => !block.start || !block.end || block.start >= block.end)) {
    error.value = "Each training block must end after it starts.";
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    update(await apiJson<Preferences>("/training/occupancy/training-blocks", {
      method: "PUT", body: JSON.stringify({ blocks: draft.value }),
    }));
    message.value = "Training times saved.";
  } catch { error.value = "Could not save your training times."; }
  finally { busy.value = false; }
}

onMounted(async () => {
  await load();
  if (location.hash === "#training-times") {
    await nextTick();
    panel.value?.scrollIntoView({ block: "start" });
    panel.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <section id="training-times" ref="panel" class="dashboard-panel dashboard-inset training-times"
    aria-labelledby="training-times-heading" tabindex="-1">
    <h2 id="training-times-heading">Preferred training times</h2>
    <LoadingSkeleton v-if="!loaded" label="Loading training times…" />
    <InlineNotice v-else-if="!settings && error" tone="error">
      {{ error }} <button type="button" @click="load">Retry</button>
    </InlineNotice>
    <form v-else-if="settings" @submit.prevent="save">
      <p class="muted">Set the weekly times you can train. Gym Occupancy uses your gym’s local time.</p>
      <fieldset v-for="(block, index) in draft" :key="index">
        <legend class="visually-hidden">Training block {{ index + 1 }}</legend>
        <label>Day
          <select v-model="block.weekday" aria-label="Day" :disabled="busy">
            <option v-for="day in weekdays" :key="day" :value="day.toUpperCase()">{{ day }}</option>
          </select>
        </label>
        <label>Starts<input v-model="block.start" type="time" required :disabled="busy"></label>
        <label>Ends<input v-model="block.end" type="time" required :disabled="busy"></label>
        <button type="button" :disabled="busy" :aria-label="'Remove training block ' + (index + 1)"
          @click="draft.splice(index, 1)">Remove</button>
      </fieldset>
      <div class="training-times-actions">
        <button type="button" :disabled="busy || draft.length >= 14"
          @click="draft.push({ weekday: 'MONDAY', start: '17:00', end: '20:00' })">Add time block</button>
        <button type="submit" class="dashboard-primary" :disabled="busy || !dirty">Save training times</button>
      </div>
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <InlineNotice v-if="message">{{ message }}</InlineNotice>
    </form>
  </section>
</template>

<style scoped>
.training-times { scroll-margin-block-start: 72px; }
.training-times form { display: grid; gap: 10px; }
.training-times form p { margin: 0; }
.training-times fieldset {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr));
  align-items: end;
  gap: 8px;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.training-times label { display: grid; gap: 4px; min-inline-size: 0; font-size: .8rem; }
.training-times input { min-inline-size: 0; inline-size: 100%; }
.training-times-actions { display: flex; flex-wrap: wrap; gap: 7px; }
</style>
