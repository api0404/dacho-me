<script setup lang="ts">
import { computed, ref } from "vue";
import RowMenu from "../../shared/RowMenu.vue";
import {
  maxRules,
  rulesByCategory,
  withRule,
  withoutRule,
} from "./activity-model";
import type { Rule } from "./types";
import "../../shared/rule-list.css";

const props = defineProps<{
  rules: Rule[];
  busy: boolean;
  /** Applies a change to the latest saved rules. Resolves to false on failure. */
  change: (
    update: (rules: Rule[]) => Rule[],
    message: string,
  ) => Promise<boolean>;
}>();
const groups = computed(() => rulesByCategory(props.rules));
const draft = ref<Rule>(),
  original = ref<Rule>(),
  renaming = ref<{ from: string; to: string }>();

function edit(rule?: Rule) {
  renaming.value = undefined;
  original.value = rule;
  draft.value = rule ? { ...rule } : { kind: "app", pattern: "", category: "" };
}
async function save() {
  const next = draft.value,
    previous = original.value;
  if (!next) return;
  const done = await props.change(
    (rules) => withRule(previous ? withoutRule(rules, previous) : rules, next),
    "Category saved for past and future activity.",
  );
  if (done) draft.value = undefined;
}
async function remove() {
  const rule = original.value;
  if (!rule || !confirm(`Stop assigning ${rule.pattern} to ${rule.category}?`))
    return;
  if (await props.change((rules) => withoutRule(rules, rule), "Rule removed."))
    draft.value = undefined;
}
function startRename(category: string) {
  draft.value = undefined;
  renaming.value = { from: category, to: category };
}
async function rename() {
  if (!renaming.value) return;
  const { from, to } = renaming.value;
  const done = await props.change(
    (rules) =>
      rules.map((rule) =>
        rule.category === from ? { ...rule, category: to } : rule,
      ),
    "Category renamed.",
  );
  if (done) renaming.value = undefined;
}
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
  >
    <header class="rule-heading">
      <h2>App and website categories</h2>
      <button
        type="button"
        :disabled="rules.length >= maxRules"
        @click="edit()"
      >
        Add rule
      </button>
    </header>
    <p class="muted">
      You can also assign a category directly in Digital Activity. Changes apply
      to past and future activity.
    </p>
    <form v-if="draft" class="rule-form" @submit.prevent="save">
      <label
        >Count<select v-model="draft.kind">
          <option value="app">An app</option>
          <option value="domain">One website address</option>
          <option value="domain_suffix">A website with all subdomains</option>
        </select></label
      >
      <label
        >{{ draft.kind === "app" ? "App name" : "Website"
        }}<input
          v-model.trim="draft.pattern"
          maxlength="253"
          required
          autocapitalize="off"
          :placeholder="draft.kind === 'app' ? 'code' : 'example.com'"
      /></label>
      <label
        >As<input
          v-model.trim="draft.category"
          maxlength="50"
          required
          list="digital-rule-categories"
          placeholder="Category"
          aria-label="Category"
      /></label>
      <datalist id="digital-rule-categories">
        <option
          v-for="group in groups"
          :key="group.category"
          :value="group.category"
        ></option>
      </datalist>
      <div class="page-toolbar-controls">
        <button type="submit" class="dashboard-primary" :disabled="busy">
          Save rule
        </button>
        <button type="button" :disabled="busy" @click="draft = undefined">
          Cancel
        </button>
        <button
          v-if="original"
          type="button"
          class="danger"
          :disabled="busy"
          @click="remove"
        >
          Remove
        </button>
      </div>
    </form>
    <p v-if="!groups.length && !draft">No categories assigned yet.</p>
    <ul class="rule-list">
      <li v-for="group in groups" :key="group.category">
        <form
          v-if="renaming?.from === group.category"
          class="rule-form rule-rename"
          @submit.prevent="rename"
        >
          <label
            >Category name<input
              v-model.trim="renaming.to"
              maxlength="50"
              required
          /></label>
          <div class="page-toolbar-controls">
            <button type="submit" class="dashboard-primary" :disabled="busy">
              Rename
            </button>
            <button type="button" @click="renaming = undefined">Cancel</button>
          </div>
        </form>
        <template v-else>
          <div>
            <p>
              <strong>{{ group.category }}</strong>
            </p>
            <div class="rule-patterns">
              <button
                v-for="rule in group.rules"
                :key="rule.kind + rule.pattern"
                type="button"
                :aria-label="`Edit ${rule.pattern} in ${group.category}`"
                @click="edit(rule)"
              >
                {{ (rule.kind === "domain_suffix" ? "*." : "") + rule.pattern }}
              </button>
            </div>
          </div>
          <RowMenu :label="'Actions for ' + group.category">
            <button type="button" @click="startRename(group.category)">
              Rename category
            </button>
          </RowMenu>
        </template>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.rule-patterns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.rule-patterns button {
  min-height: 36px;
  padding: 4px 10px;
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
.rule-rename {
  width: 100%;
}
</style>
