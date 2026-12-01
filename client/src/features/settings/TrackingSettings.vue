<script setup lang="ts">
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import type { WeightSettings } from "../weight/model";
import type { Analytics } from "../training/model";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
const props = defineProps<{ area: string }>();
const weight = ref<WeightSettings>(); const program = ref<Analytics>(); const target = ref(80);
const busy = ref(false), loaded = ref(false); const error = ref(""), message = ref("");
async function load() { error.value=""; try { if (props.area === "body") { weight.value = await apiJson<WeightSettings>("/weight/settings"); target.value = weight.value.target; } else program.value = await apiJson<Analytics>("/training/analytics"); } catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not load preferences."; } finally { loaded.value = true; } }
async function save() { busy.value = true; error.value = ""; message.value = ""; try { const result = await apiJson<{target:number}>("/weight/target",{method:"PUT",body:JSON.stringify({target:target.value})}); target.value=result.target; message.value="Target saved."; } catch(cause) { error.value=cause instanceof Error?cause.message:"Could not save target."; } finally {busy.value=false;} }
onMounted(load);
</script>
<template><div class="dashboard-stack">
  <LoadingSkeleton v-if="!loaded" label="Loading preferences…" />
  <InlineNotice v-if="error" tone="error">{{ error }} <button type="button" @click="load">Retry</button></InlineNotice>
  <InlineNotice v-if="message">{{ message }}</InlineNotice>
  <section v-if="area === 'body' && weight" class="dashboard-panel dashboard-inset"><h2>Weight target</h2><form @submit.prevent="save"><label>Target weight (kg)<input v-model.number="target" type="number" inputmode="decimal" min="1" max="1000" step="any" required></label><button :disabled="busy">Save target</button></form></section>
  <section v-if="area === 'activity' && program" class="dashboard-panel dashboard-inset"><h2>Training plan</h2><p v-if="program.planSource && !program.planError">{{ program.program.days.length }} planned days · {{ program.program.sets ?? '—' }} sets</p><p v-else class="muted">Connect your training plan in Notion settings.</p><a href="/training#program">View split and exercise targets</a></section>
  <div class="settings-group"><a v-if="area === 'body'" class="settings-row" href="/weight#body">Body measurements</a><a v-if="area === 'activity'" class="settings-row" href="/more?settings=boostcamp">Boostcamp synchronization</a><a v-if="area === 'activity'" class="settings-row" href="/more?settings=apple-health">Apple Health & Shortcuts</a><a class="settings-row" :href="'/more?settings=' + area + '&advanced=databases'">Advanced database configuration</a></div>
</div></template>
