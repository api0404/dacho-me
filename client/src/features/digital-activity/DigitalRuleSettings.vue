<script setup lang="ts">
import { maxRules } from "./activity-model";
import type { Rule } from "./types";

defineProps<{ busy: boolean }>();
const rules = defineModel<Rule[]>({ required: true });
const emit = defineEmits<{ save: [] }>();
function add() {
  if (rules.value.length < maxRules)
    rules.value.push({ kind: "app", pattern: "", category: "" });
}
function move(from: number, step: number) {
  const to = from + step;
  if (to < 0 || to >= rules.value.length) return;
  const next = [...rules.value];
  [next[from], next[to]] = [next[to], next[from]];
  rules.value = next;
}
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
  >
    <h2>Category rules</h2>
    <p class="muted">
      Assign categories directly from activity or the App and Domain rankings.
      Use these advanced rules for exceptions. Exact rules take priority over
      suffix rules; first matching rule within each group wins. Original
      sanitized events are unchanged.
    </p>
    <form class="tracker-form digital-rules" @submit.prevent="emit('save')">
      <div v-for="(rule, i) in rules" :key="i" class="digital-rule">
        <label
          >Match<select v-model="rule.kind">
            <option value="app">Application</option>
            <option value="domain">Exact domain</option>
            <option value="domain_suffix">Domain and subdomains</option>
          </select></label
        >
        <label
          >Pattern<input v-model.trim="rule.pattern" maxlength="253" required
        /></label>
        <label
          >Category<input v-model.trim="rule.category" maxlength="50" required
        /></label>
        <div class="tracker-actions">
          <button
            type="button"
            :disabled="i === 0"
            @click="move(i, -1)"
            :aria-label="'Move rule ' + (i + 1) + ' up'"
          >
            Up</button
          ><button
            type="button"
            :disabled="i === rules.length - 1"
            @click="move(i, 1)"
            :aria-label="'Move rule ' + (i + 1) + ' down'"
          >
            Down</button
          ><button
            type="button"
            @click="rules.splice(i, 1)"
            :aria-label="'Remove rule ' + (i + 1)"
          >
            Remove
          </button>
        </div>
      </div>
      <div class="tracker-actions">
        <button type="button" :disabled="rules.length >= maxRules" @click="add">
          Add rule</button
        ><button type="submit" :disabled="busy">Save rules</button>
      </div>
    </form>
  </section>
</template>

<style scoped src="./digital-page.css"></style>
