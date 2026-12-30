<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import {
  ageGroup,
  ageOn,
  groupLabel,
  personalDetailsHref,
  type NutrientProfile,
  type ProfileSource,
} from "../nutrition/nutrients";

type Settings = NutrientProfile & { today: string; sources: ProfileSource[] };
const regions: Record<ProfileSource["id"], string> = {
  dge: "Germany and Austria",
  efsa: "European Union",
  nasem: "USA and Canada",
};
const panel = ref<HTMLElement>();
const saved = ref<Settings>();
const source = ref<ProfileSource["id"]>("dge");
const busy = ref(false),
  error = ref("");
const changed = computed(
  () => !!saved.value && source.value !== saved.value.source,
);
const preview = computed(() => {
  if (!saved.value) return undefined;
  const { birthDate, sex, today, sources } = saved.value;
  if (!birthDate || !sex)
    return {
      title: "No group yet",
      text: "The targets depend on your date of birth and sex.",
      link: "Add them in Account",
    };
  const { groups } = sources.find((item) => item.id === source.value)!;
  const group = ageGroup(groups, ageOn(birthDate, today));
  if (!group)
    return {
      title: "No group for this age yet",
      text: "Amounts are shown without a rating.",
    };
  return {
    title: `Your group: ${sex}, ${groupLabel(group)}`,
    text:
      group.to === null
        ? "Stays the same from here on."
        : `Changes by itself when you turn ${group.to + 1}.`,
  };
});
function apply(settings: Settings) {
  saved.value = settings;
  source.value = settings.source;
}
async function load() {
  error.value = "";
  try {
    apply(
      await apiJson<Settings>("/nutrition/nutrient-profile", {
        cache: "no-store",
      }),
    );
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not load nutrient targets.";
  }
}
async function save() {
  busy.value = true;
  error.value = "";
  try {
    apply(
      await apiJson<Settings>("/nutrition/nutrient-profile", {
        method: "PUT",
        body: JSON.stringify({ source: source.value }),
      }),
    );
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not save nutrient targets.";
  } finally {
    busy.value = false;
  }
}
onMounted(async () => {
  await load();
  if (location.hash === "#nutrient-targets") {
    await nextTick();
    panel.value?.scrollIntoView({ block: "start" });
    panel.value?.focus({ preventScroll: true });
  }
});
</script>
<template>
  <section
    id="nutrient-targets"
    ref="panel"
    class="dashboard-panel dashboard-inset"
    aria-labelledby="nutrient-targets-heading"
    tabindex="-1"
  >
    <h2 id="nutrient-targets-heading">Nutrient targets</h2>
    <p class="muted nutrient-intro">Vitamins, minerals, fiber and omega-3</p>
    <InlineNotice v-if="error" tone="error"
      >{{ error }}
      <button v-if="!saved" type="button" @click="load">
        Retry
      </button></InlineNotice
    >
    <LoadingSkeleton
      v-if="!saved && !error"
      layout="form"
      label="Loading nutrient targets…"
    />
    <form v-if="saved" class="tracker-form" @submit.prevent="save">
      <fieldset class="nutrient-source">
        <legend class="visually-hidden">Source of the targets</legend>
        <label v-for="item in saved.sources" :key="item.id">
          <input
            v-model="source"
            type="radio"
            name="nutrient-source"
            :value="item.id"
          />
          <span
            >{{ item.name }}<small>{{ regions[item.id] }}</small></span
          >
        </label>
      </fieldset>
      <p v-if="preview" class="nutrient-group" role="status">
        <strong>{{ preview.title }}</strong><span
          >{{ preview.text }}
          <a v-if="preview.link" :href="personalDetailsHref">{{
            preview.link
          }}</a></span
        >
      </p>
      <button
        type="submit"
        class="dashboard-primary"
        :disabled="busy || !changed"
      >
        {{ busy ? "Saving…" : changed ? "Save nutrient targets" : "Saved" }}
      </button>
    </form>
  </section>
</template>
<style scoped>
.nutrient-intro {
  margin: -4px 0 12px;
  font-size: 0.85rem;
}
.nutrient-source {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 0;
  border: 0;
}
.nutrient-source label {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  color: var(--text);
  font-size: 0.9375rem;
  cursor: pointer;
}
.nutrient-source label:has(:checked) {
  border-color: var(--accent-border);
  background: var(--accent-surface);
}
.nutrient-source label:has(:focus-visible) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.nutrient-source input {
  width: 18px;
  height: 18px;
  min-height: 0;
  margin: 0;
  accent-color: var(--accent);
}
.nutrient-source input:focus-visible {
  outline: none;
}
.nutrient-source small {
  display: block;
  color: var(--muted);
}
.nutrient-group {
  display: grid;
  gap: 2px;
  margin: 0;
}
.nutrient-group strong {
  color: var(--text);
  font-weight: 550;
}
</style>
