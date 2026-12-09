<script setup lang="ts">
import { usePageRefresh } from "../../shared/pageRefresh";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { toast } from "../../shared/mobile/toast";
import type { BoostcampStatus } from "../boostcamp/status";
const props = defineProps<{ enabled: boolean; refreshing: boolean; activityShortcut: boolean }>();
const emit = defineEmits<{ synced: []; activitySync: [] }>();
const status = ref<BoostcampStatus>();
const starting = ref(false), checking = ref(false), active = ref(true);
const error = ref(""), message = ref("");
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const syncing = computed(() => props.enabled && (starting.value || status.value?.running === true));
const connected = computed(() => status.value?.boostcampConnected);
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
usePageRefresh(readStatus);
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
        <span class="action-icons"><AppIcon :name="syncing ? 'loading' : 'sync'" :class="{ 'action-spinning': syncing }" :size="15" /></span>
        <span class="action-copy"><strong>Sync all</strong><small aria-live="polite">{{ syncLabel }}</small><small v-if="activityShortcut">Includes Health Shortcut</small></span>
      </button>
    </div>
    <p v-if="error" role="alert" class="home-note">{{ error }} <button type="button" @click="readStatus">Check status</button> <a href="/training#settings">Training settings</a></p>
  </section>
</template>
<style scoped>
.home-actions h2 { margin: 0 0 4px; font-size: 1rem; font-weight: 550; }
.home-action-buttons { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 10px; }
.home-action-buttons > .home-action-tile {
  display: flex; align-items: center; gap: 5px; width: auto; min-width: 0; min-height: 44px;
  padding: 4px 0; border: 0; background: transparent; color: var(--text);
  text-align: left; text-decoration: none; font: inherit;
}
.home-action-buttons > .home-action-tile:not(:disabled):not([aria-disabled="true"]):hover { background: var(--panel-hover); }
.home-action-buttons > .home-action-tile:is(:disabled, [aria-disabled="true"]) { opacity: .5; cursor: not-allowed; }
.action-icons { display: flex; color: var(--muted); }
.action-copy strong { font-weight: 500; font-size: .83rem; }
.action-copy small { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.home-actions textarea { width: 100%; box-sizing: border-box; }
.action-spinning { animation: action-spin 1s linear infinite; }
@keyframes action-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .action-spinning { animation: none; } }
@container (max-width: 350px) {
  .home-action-buttons { gap: 0 7px; }
  .action-copy strong { font-size: .74rem; }
}
</style>
