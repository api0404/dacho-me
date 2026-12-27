<script setup lang="ts">
import { computed, ref } from "vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import { categoryFor, uniqueNames } from "./activity-model";
import type { Ranked, Rule } from "./types";

type Target = { kind: "app" | "domain"; pattern: string };
const props = defineProps<{
  rules: Rule[];
  categories: Ranked[];
  busy: boolean;
}>();
const emit = defineEmits<{ save: [target: Target, category: string] }>();
const sheet = ref<InstanceType<typeof AppSheet>>();
const visible = ref(false),
  target = ref<Target>(),
  choice = ref(""),
  custom = ref(""),
  error = ref("");
const options = computed(() =>
  uniqueNames([
    "Development",
    "Education",
    "Communication",
    "Entertainment",
    "Gaming",
    "Administration",
    "Productivity",
    "Browser",
    "Uncategorized",
    ...props.rules.map((rule) => rule.category),
    ...props.categories.map((category) => category.name),
  ]),
);
const category = computed(() =>
  (choice.value === "__custom__" ? custom.value : choice.value).trim(),
);
function submit() {
  if (!target.value || !category.value || category.value.length > 50) return;
  error.value = "";
  emit("save", target.value, category.value);
}
defineExpose({
  open(kind: Target["kind"], pattern: string) {
    target.value = { kind, pattern };
    const current =
      kind === "app"
        ? categoryFor(props.rules, pattern, null)
        : categoryFor(props.rules, null, pattern);
    choice.value = options.value.includes(current) ? current : "";
    custom.value = "";
    error.value = "";
    visible.value = true;
  },
  hide() {
    visible.value = false;
  },
  finish() {
    sheet.value?.dismiss();
    visible.value = false;
  },
  fail(message: string) {
    error.value = message;
  },
});
</script>

<template>
  <AppSheet
    ref="sheet"
    :open="visible"
    title="Assign category"
    close-text="Cancel"
    @close="visible = false"
  >
    <form v-if="target" class="tracker-form" @submit.prevent="submit">
      <p>
        <strong>{{ target.pattern }}</strong> ·
        {{ target.kind === "app" ? "Application" : "Domain" }}
      </p>
      <label
        >Category<select v-model="choice" aria-label="Category" required>
          <option disabled value="">Choose a category</option>
          <option v-for="name in options" :key="name" :value="name">
            {{ name }}
          </option>
          <option value="__custom__">Create new category…</option>
        </select></label
      >
      <label v-if="choice === '__custom__'"
        >New category<input v-model.trim="custom" maxlength="50" required
      /></label>
      <small
        >Applies to past and future matching activity. This exact rule takes
        priority over other matching rules.</small
      >
      <p v-if="error" role="alert">{{ error }}</p>
      <button type="submit" :disabled="busy || !category">Save category</button>
    </form>
  </AppSheet>
</template>

<style scoped src="./digital-page.css"></style>
