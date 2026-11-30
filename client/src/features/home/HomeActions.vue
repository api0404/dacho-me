<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { toast } from "../../shared/mobile/toast";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import type { BoostcampStatus } from "../boostcamp/status";
import type { Analytics } from "../training/model";
import { sessionLabel } from "../training/model";
import { latestWorkoutPrompt } from "./model";
const props = defineProps<{ training?: Analytics; enabled: boolean; refreshing: boolean }>();
const emit = defineEmits<{ synced: [] }>();
const status = ref<BoostcampStatus>();
const starting = ref(false), checking = ref(false), active = ref(true), fallback = ref(false);
const error = ref(""), message = ref("");
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const syncing = computed(() => starting.value || status.value?.running === true);
const connected = computed(() => status.value?.notionConnected && status.value.boostcampConnected && status.value.dataSource);
const analysis = computed(() => latestWorkoutPrompt(props.training));
const prompt = ref("");
const lastSync = computed(() => status.value?.lastSuccess ? new Date(status.value.lastSuccess).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "");
function schedule() {
  clearTimeout(timer);
  if (active.value && status.value?.running) timer = setTimeout(() => { void readStatus(); }, 3000);
}
function accept(next: BoostcampStatus) {
  const finished = (status.value?.running || starting.value) && !next.running;
  error.value = next.error ? "Sync failed. Open Training settings for details." : "";
  status.value = next;
  if (finished) {
    if (next.error) error.value = "Sync failed. Open Training settings for details.";
    else {
      message.value = next.result?.attention ? "Sync finished · some entries need review in Training settings." : next.result && !next.result.create && !next.result.update ? "Sync complete · no new or changed sets." : "Sync complete.";
      window.dispatchEvent(new Event("dacho:clear-records"));
      emit("synced");
      toast(message.value);
    }
  }
  schedule();
}
async function readStatus() {
  if (!props.enabled || checking.value || starting.value || document.hidden) { schedule(); return; }
  checking.value = true;
  const version = generation;
  try { const next = await apiJson<BoostcampStatus>("/boostcamp/status", { cache: "no-store" }); if (version === generation) accept(next); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not check sync status."; schedule(); }
  finally { checking.value = false; }
}
async function sync() {
  if (syncing.value) return;
  generation++;
  starting.value = true; error.value = ""; message.value = "";
  try { accept(await apiJson<BoostcampStatus>("/boostcamp/sync", { method: "POST" })); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not start sync."; }
  finally { starting.value = false; }
}
async function copyPrompt() {
  if (!analysis.value || syncing.value || props.refreshing) return;
  prompt.value = analysis.value.prompt;
  try { await navigator.clipboard.writeText(prompt.value); toast("Workout prompt copied. Paste it into ChatGPT."); }
  catch { fallback.value = true; }
}
function activate() { active.value = true; void readStatus(); schedule(); }
watch(() => props.enabled, enabled => { if (enabled) activate(); else clearTimeout(timer); });
onMounted(activate);
onActivated(activate);
onDeactivated(() => { active.value = false; clearTimeout(timer); });
onUnmounted(() => { active.value = false; clearTimeout(timer); });
</script>
<template>
  <section class="home-actions" aria-labelledby="home-actions-heading">
    <h2 id="home-actions-heading">Quick actions</h2>
    <div class="home-action-buttons">
      <button v-if="enabled" type="button" :disabled="syncing || !connected" @click="sync">{{ syncing ? 'Syncing Boostcamp…' : 'Sync Boostcamp' }}</button>
      <button v-if="enabled" type="button" :disabled="!analysis || syncing || refreshing" @click="copyPrompt">Copy workout prompt</button>
      <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT <AppIcon name="external" :size="16" /></a>
    </div>
    <p v-if="enabled && syncing" class="home-note" role="status">Sync running · your workout prompt will refresh when it finishes.</p>
    <p v-else-if="enabled && message" class="home-note" role="status">{{ message }}</p>
    <p v-else-if="enabled && lastSync" class="home-note">Last sync · {{ lastSync }}</p>
    <p v-if="enabled && analysis" class="home-note">Prompt: latest saved workout · {{ sessionLabel(analysis.session) }} · {{ analysis.session.day }}. Copy, then paste into ChatGPT with Notion connected.</p>
    <p v-if="enabled && status && !connected" class="home-note"><a href="/training#settings">Connect Boostcamp and Notion</a> to sync.</p>
    <p v-if="enabled && error" role="alert" class="home-note">{{ error }} <button type="button" @click="readStatus">Check status</button> <a href="/training#settings">Training settings</a></p>
    <AppSheet :open="fallback" title="Workout analysis prompt" @close="fallback = false">
      <p>Copy this prompt and paste it into ChatGPT.</p>
      <textarea :value="prompt" rows="10" readonly aria-label="Workout analysis prompt" @focus="($event.target as HTMLTextAreaElement).select()" />
      <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT <AppIcon name="external" :size="16" /></a>
    </AppSheet>
  </section>
</template>
