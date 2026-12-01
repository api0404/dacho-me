<script setup lang="ts">
import ChatGPTLink from "../../shared/ChatGPTLink.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { today, formatDay, fmt, type Day } from "../nutrition/types";
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { toast } from "../../shared/mobile/toast";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import type { BoostcampStatus } from "../boostcamp/status";
import type { Analytics } from "../training/model";
import { sessionLabel } from "../training/model";
import { latestWorkoutPrompt, progressPrompt, chatGPTPromptUrl, type ProgressSources } from "./model";
const props = defineProps<{ training?: Analytics; enabled: boolean; refreshing: boolean; nutritionEnabled: boolean; nutrition?: Day; isToday: boolean; sources: ProgressSources; activityShortcut: boolean }>();
const emit = defineEmits<{ synced: []; completed: []; activitySync: [] }>();
const status = ref<BoostcampStatus>();
const starting = ref(false), checking = ref(false), active = ref(true), fallback = ref(false);
const error = ref(""), message = ref("");
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const syncing = computed(() => props.enabled && (starting.value || status.value?.running === true));
const connected = computed(() => status.value?.notionConnected && status.value.boostcampConnected && status.value.dataSource);
const analysis = computed(() => latestWorkoutPrompt(props.training));
const progress = computed(() => progressPrompt(today(), props.sources));
const prompt = ref("");
const promptTitle = ref("Analysis prompt");
const completing = ref(false), completedLocally = ref("");
const completionError = ref("");
const complete = computed(() => completedLocally.value === today() || !!props.nutrition && ["Vollständig", "Wahrscheinlich vollständig"].includes(props.nutrition.completeness));
const canComplete = computed(() => props.nutritionEnabled && props.isToday && !!props.nutrition?.count && !props.nutrition.duplicateDay && !complete.value && !props.refreshing && !completing.value);
const promptReady = computed(() => !syncing.value && !props.refreshing);
const syncLabel = computed(() => syncing.value ? "Syncing Boostcamp…" : message.value || (props.enabled && connected.value ? (lastSync.value ? "Last sync · " + lastSync.value : "Boostcamp ready") : "Refresh connected data"));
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
  if (!props.enabled || !connected.value) { message.value = ""; error.value = ""; emit("synced"); if (props.activityShortcut) emit("activitySync"); return; }
  generation++;
  starting.value = true; error.value = ""; message.value = "";
  try {
    const request = apiJson<BoostcampStatus>("/boostcamp/sync", { method: "POST", keepalive: true });
    if (props.activityShortcut) emit("activitySync");
    accept(await request);
  }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not start sync."; emit("synced"); }
  finally { starting.value = false; }
}
async function completeDay() {
  if (!canComplete.value) return;
  completing.value = true; completionError.value = "";
  try {
    const day = today();
    await apiJson("/nutrition/day/completion", { method: "PUT", body: JSON.stringify({ day, complete: true }) });
    completedLocally.value = day;
    emit("completed");
    toast("Day marked complete.");
  } catch (cause) { completionError.value = cause instanceof Error ? cause.message : "Could not complete the day."; }
  finally { completing.value = false; }
}
watch(() => props.nutrition, value => { if (value) completedLocally.value = ""; });
function handoff(event: MouseEvent, text: string | null | undefined, title: string) {
  if (!text || !promptReady.value) { event.preventDefault(); return; }
  prompt.value = text;
  promptTitle.value = title;
  void (async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Analysis prompt copied as a fallback.");
    } catch { fallback.value = true; }
  })();
}
function activate() { active.value = true; void readStatus(); schedule(); }
watch(() => props.enabled, enabled => { if (enabled) activate(); else clearTimeout(timer); });
onMounted(activate);
onActivated(activate);
onDeactivated(() => { active.value = false; clearTimeout(timer); });
onUnmounted(() => { active.value = false; clearTimeout(timer); });
</script>
<template>
  <section class="home-actions home-card" aria-labelledby="home-actions-heading">
    <h2 id="home-actions-heading">Quick actions</h2>
    <div class="home-action-buttons">
      <button type="button" class="home-action-tile" :disabled="syncing || refreshing || checking" @click="sync" aria-label="Sync all">
        <span class="action-icons"><AppIcon :name="syncing ? 'loading' : 'sync'" :class="{ 'action-spinning': syncing }" :size="19" /><AppIcon name="right" :size="15" /></span>
        <span class="action-copy"><strong>Sync all</strong><small aria-live="polite">{{ syncLabel }}</small><small v-if="activityShortcut">Includes Health Shortcut</small></span>
      </button>
      <button type="button" class="home-action-tile" :disabled="!canComplete" aria-label="Complete day" @click="completeDay">
        <span class="action-icons"><AppIcon name="check" :size="19" /><AppIcon name="right" :size="15" /></span>
        <span class="action-copy"><strong>{{ complete ? 'Day complete' : 'Complete day' }}</strong><small>{{ completing ? 'Saving…' : complete ? 'Nutrition marked complete' : !nutritionEnabled ? 'Nutrition unavailable' : !isToday ? 'Switch to today to complete' : nutrition?.duplicateDay ? 'Resolve duplicate daily logs' : nutrition?.count ? 'Nutrition · ' + fmt(nutrition.totals.kcal) + ' kcal' : 'No food logged today' }}</small></span>
      </button>
      <a class="home-action-tile" :href="progress && promptReady ? chatGPTPromptUrl(progress) : undefined" role="link" :aria-disabled="!progress || !promptReady" aria-label="Analyze progress" target="_blank" rel="noopener noreferrer external" @click="handoff($event, progress, 'Progress analysis prompt')">
        <span class="action-icons"><AppIcon name="analysis" :size="19" /><AppIcon name="external" :size="15" /></span>
        <span class="action-copy"><strong>Analyze progress</strong><small>{{ progress ? 'Last 28 days · Notion' : 'Connect a data source' }}</small></span>
      </a>
      <a class="home-action-tile" :href="analysis && promptReady ? chatGPTPromptUrl(analysis.prompt) : undefined" role="link" :aria-disabled="!analysis || !promptReady" aria-label="Analyze workout" target="_blank" rel="noopener noreferrer external" @click="handoff($event, analysis?.prompt, 'Workout analysis prompt')">
        <span class="action-icons"><AppIcon name="training" :size="19" /><AppIcon name="external" :size="15" /></span>
        <span class="action-copy"><strong>Analyze workout</strong><small>{{ analysis ? sessionLabel(analysis.session) + (analysis.session.day ? ' · ' + formatDay(analysis.session.day) : '') : 'No saved workout available' }}</small></span>
      </a>
    </div>
    <p v-if="error" role="alert" class="home-note">{{ error }} <button type="button" @click="readStatus">Check status</button> <a href="/training#settings">Training settings</a></p>
    <p v-if="completionError" role="alert" class="home-note">{{ completionError }}</p>
    <AppSheet :open="fallback" :title="promptTitle" @close="fallback = false">
      <p>Copy this prompt and paste it into ChatGPT if it was not prefilled.</p>
      <textarea :value="prompt" rows="10" readonly :aria-label="promptTitle" @focus="($event.target as HTMLTextAreaElement).select()" />
      <ChatGPTLink />
    </AppSheet>
  </section>
</template>
<style scoped>
.home-actions h2 { margin: 0 0 12px; font-size: 1rem; font-weight: 550; }
.home-action-buttons { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.home-action-buttons > .home-action-tile {
  display: grid; grid-template-rows: auto 1fr; gap: 12px; width: 100%; min-width: 0;
  min-height: 100px; padding: 12px; border: 1px solid var(--line); border-radius: var(--control-radius);
  background: transparent; color: var(--text); text-align: left; text-decoration: none; font: inherit; box-sizing: border-box;
}
.home-action-buttons > .home-action-tile:not(:disabled):not([aria-disabled="true"]):hover { background: var(--panel-hover); }
.home-action-buttons > .home-action-tile:is(:disabled, [aria-disabled="true"]) { opacity: .5; cursor: not-allowed; }
.action-icons { display: flex; align-items: center; justify-content: space-between; gap: 4px; color: var(--muted); }
.action-copy { display: grid; align-content: end; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
.action-copy strong { font-size: .88rem; font-weight: 550; line-height: 1.3; }
.action-copy small { color: var(--muted); font-size: .76rem; line-height: 1.35; }
.home-actions textarea { width: 100%; box-sizing: border-box; }
.action-spinning { animation: action-spin 1s linear infinite; }
@keyframes action-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .action-spinning { animation: none; } }
@media (max-width: 350px) { .home-action-buttons > .home-action-tile { padding: 10px; gap: 9px; } }
</style>
