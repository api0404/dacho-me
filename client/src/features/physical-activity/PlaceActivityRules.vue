<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { computed, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import RowMenu from "../../shared/RowMenu.vue";
import { formatDuration } from "../../shared/format";
import "../../shared/rule-list.css";
type Rule = {
  zoneId: string;
  sport: string;
  minimumMinutes: number;
  maximumMinutes: number;
  enabled: boolean;
};
type Config = {
  rules: Rule[];
  zones: { id: string; name: string; enabled: boolean }[];
};
const props = defineProps<{ open: boolean; inline?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const config = ref<Config>(),
  error = ref(""),
  busy = ref(false);
// An existing rule keeps its place; a new one starts without one.
const draft = ref<Rule>(),
  adding = ref(false);
const zoneName = (id: string) =>
  config.value?.zones.find((zone) => zone.id === id)?.name ?? "Removed place";
const freeZones = computed(
  () =>
    config.value?.zones.filter(
      (zone) => !config.value!.rules.some((rule) => rule.zoneId === zone.id),
    ) ?? [],
);
const base = "/training/sports/place-rules";
async function load() {
  error.value = "";
  try {
    config.value = await apiJson<Config>(base);
  } catch (e) {
    error.value = errorMessage(e, "Could not load rules.");
  }
}
watch(
  () => props.open,
  (open) => {
    if (open) void load();
  },
  { immediate: true },
);
function add() {
  adding.value = true;
  draft.value = {
    zoneId: "",
    sport: "",
    minimumMinutes: 30,
    maximumMinutes: 480,
    enabled: true,
  };
}
function edit(rule: Rule) {
  adding.value = false;
  draft.value = { ...rule };
}
async function change(work: () => Promise<unknown>, failure: string) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await work();
    draft.value = undefined;
    await load();
  } catch (e) {
    error.value = errorMessage(e, failure);
  } finally {
    busy.value = false;
  }
}
const save = ({
  zoneId,
  sport,
  minimumMinutes,
  maximumMinutes,
  enabled,
}: Rule) =>
  change(
    () =>
      apiJson(base, {
        method: "PUT",
        body: JSON.stringify({
          zoneId,
          sport,
          minimumMinutes,
          maximumMinutes,
          enabled,
        }),
      }),
    "Could not save rule.",
  );
function remove(rule: Rule) {
  if (confirm("Remove this activity rule? Recorded activities are kept."))
    void change(
      () => apiJson(base + "/" + rule.zoneId, { method: "DELETE" }),
      "Could not remove rule.",
    );
}
</script>
<template>
  <component
    :is="inline ? 'section' : AppSheet"
    v-bind="
      inline
        ? { class: 'dashboard-panel dashboard-inset dashboard-stack' }
        : { open, title: 'Activities from places', closeText: 'Done' }
    "
    @close="emit('close')"
  >
    <h2 v-if="inline">Activities from places</h2>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <template v-if="config">
      <p class="muted">
        After a visit, dacho.me suggests the activity and you confirm it. New
        rules apply to future visits.
      </p>
      <ul v-if="config.rules.length" class="rule-list">
        <li
          v-for="rule in config.rules"
          :key="rule.zoneId"
          :class="{ paused: !rule.enabled }"
        >
          <div>
            <p>
              At <strong>{{ zoneName(rule.zoneId) }}</strong>, suggest
              <strong>{{ rule.sport }}</strong>
            </p>
            <small
              >For visits from {{ formatDuration(rule.minimumMinutes * 60) }} to
              {{ formatDuration(rule.maximumMinutes * 60)
              }}{{ rule.enabled ? "" : " · Paused" }}</small
            >
          </div>
          <RowMenu :label="'Actions for the rule at ' + zoneName(rule.zoneId)">
            <button type="button" :disabled="busy" @click="edit(rule)">
              Edit
            </button>
            <button
              type="button"
              :disabled="busy"
              @click="save({ ...rule, enabled: !rule.enabled })"
            >
              {{ rule.enabled ? "Pause" : "Resume" }}
            </button>
            <button
              type="button"
              class="danger"
              :disabled="busy"
              @click="remove(rule)"
            >
              Remove
            </button>
          </RowMenu>
        </li>
      </ul>
      <p v-else-if="!draft && config.zones.length">No rules yet.</p>
      <p v-if="!config.zones.length">
        Save a place in <a href="/places#zones">Places</a> first.
      </p>
      <form v-if="draft" class="rule-form" @submit.prevent="save(draft)">
        <label
          >When I’m at<select
            v-model="draft.zoneId"
            required
            :disabled="!adding"
          >
            <option value="" disabled>Choose a place</option>
            <option
              v-for="zone in adding ? freeZones : config.zones"
              :key="zone.id"
              :value="zone.id"
            >
              {{ zone.name }}{{ zone.enabled ? "" : " (disabled)" }}
            </option>
          </select></label
        >
        <label
          >Suggest<input
            v-model="draft.sport"
            maxlength="80"
            required
            placeholder="For example, climbing"
        /></label>
        <div class="rule-pair">
          <label
            >From (minutes)<input
              v-model.number="draft.minimumMinutes"
              type="number"
              inputmode="numeric"
              min="5"
              max="720"
              required
          /></label>
          <label
            >To (minutes)<input
              v-model.number="draft.maximumMinutes"
              type="number"
              inputmode="numeric"
              :min="draft.minimumMinutes"
              max="1440"
              required
          /></label>
        </div>
        <div class="page-toolbar-controls">
          <button class="dashboard-primary" :disabled="busy">Save rule</button>
          <button type="button" :disabled="busy" @click="draft = undefined">
            Cancel
          </button>
        </div>
      </form>
      <div v-else-if="freeZones.length">
        <button type="button" @click="add">Add rule</button>
      </div>
    </template>
  </component>
</template>
