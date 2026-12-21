<script setup lang="ts">
import { ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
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
const draft = ref<Rule>({
  zoneId: "",
  sport: "",
  minimumMinutes: 30,
  maximumMinutes: 480,
  enabled: true,
});
const base = "/training/sports/place-rules";
async function load() {
  error.value = "";
  try {
    config.value = await apiJson<Config>(base);
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not load rules.";
  }
}
watch(
  () => props.open,
  (open) => {
    if (open) void load();
  },
  { immediate: true },
);
function select(zoneId: string) {
  const rule = config.value?.rules.find((r) => r.zoneId === zoneId);
  draft.value = rule
    ? { ...rule }
    : {
        zoneId,
        sport: "",
        minimumMinutes: 30,
        maximumMinutes: 480,
        enabled: true,
      };
}
async function save() {
  busy.value = true;
  error.value = "";
  try {
    const { zoneId, sport, minimumMinutes, maximumMinutes, enabled } =
      draft.value;
    await apiJson(base, {
      method: "PUT",
      body: JSON.stringify({
        zoneId,
        sport,
        minimumMinutes,
        maximumMinutes,
        enabled,
      }),
    });
    await load();
    select("");
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not save rule.";
  } finally {
    busy.value = false;
  }
}
async function remove() {
  if (
    !draft.value.zoneId ||
    !confirm("Remove this activity rule? Recorded activities are kept.")
  )
    return;
  busy.value = true;
  try {
    await apiJson(base + "/" + draft.value.zoneId, { method: "DELETE" });
    await load();
    select("");
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Could not remove rule.";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <component
    :is="inline ? 'section' : AppSheet"
    v-bind="
      inline
        ? { class: 'dashboard-panel dashboard-inset' }
        : { open, title: 'Places activity rules', closeText: 'Done' }
    "
    @close="emit('close')"
  >
    <h2 v-if="inline">Places activity rules</h2>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
    <div v-if="config" class="activity-editor">
      <p class="muted">
        Map any saved Places zone to a sport. Completed visits matching the
        duration limits will appear for confirmation. New rules apply to future
        visits only.
      </p>
      <button
        v-for="rule in config.rules"
        :key="rule.zoneId"
        type="button"
        class="activity-session-link"
        @click="select(rule.zoneId)"
      >
        <span
          >{{ config.zones.find((z) => z.id === rule.zoneId)?.name }} ·
          {{ rule.sport }}</span
        ><small>{{ rule.enabled ? "Enabled" : "Paused" }}</small>
      </button>
      <form class="activity-editor" @submit.prevent="save">
        <label
          >Zone<select
            :value="draft.zoneId"
            required
            @change="select(($event.target as HTMLSelectElement).value)"
          >
            <option value="">Choose a zone</option>
            <option
              v-for="zone in config.zones"
              :key="zone.id"
              :value="zone.id"
            >
              {{ zone.name }}{{ zone.enabled ? "" : " (disabled)" }}
            </option>
          </select></label
        >
        <label
          >Sport<input
            v-model="draft.sport"
            maxlength="80"
            required
            placeholder="Activity name"
        /></label>
        <label
          >Minimum visit (minutes)<input
            v-model.number="draft.minimumMinutes"
            type="number"
            min="5"
            max="720"
            required
        /></label>
        <label
          >Maximum visit (minutes)<input
            v-model.number="draft.maximumMinutes"
            type="number"
            :min="draft.minimumMinutes"
            max="1440"
            required
        /></label>
        <label><input v-model="draft.enabled" type="checkbox" /> Enabled</label>
        <button class="dashboard-primary" :disabled="busy">Save rule</button>
        <button
          v-if="config.rules.some((rule) => rule.zoneId === draft.zoneId)"
          type="button"
          :disabled="busy"
          @click="remove"
        >
          Remove rule
        </button>
      </form>
    </div>
  </component>
</template>
