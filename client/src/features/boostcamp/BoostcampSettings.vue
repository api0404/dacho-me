<script setup lang="ts">
import { onMounted, ref } from "vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import type { BoostcampStatus } from "./status";

defineProps<{ statusHref?: string }>();

const status = ref<BoostcampStatus>();
const checkingStatus = ref(true);
const intervalMinutes = ref(20);
const email = ref("");
const password = ref("");
const busy = ref(false);
const message = ref("");
const scheduleAction = ref(false);

async function run(action: () => Promise<BoostcampStatus>, done: string, schedule = false) {
  scheduleAction.value = schedule;
  busy.value = true;
  message.value = "";
  try {
    status.value = await action();
    intervalMinutes.value = status.value.intervalMinutes;
    message.value = done;
  } catch (error) {
    message.value = error instanceof Error ? error.message : "Could not update the connection.";
  } finally { busy.value = false; }
}
const saveBoostcamp = async () => {
  const body = JSON.stringify({ email: email.value, password: password.value });
  password.value = "";
  await run(() => apiJson("/boostcamp/connection", { method: "PUT", body }), "Boostcamp connected.");
};
const saveSchedule = () => run(() => apiJson("/boostcamp/schedule", {
  method: "PUT",
  body: JSON.stringify({ intervalMinutes: intervalMinutes.value }),
}), "Sync interval saved.", true);
onMounted(async () => {
  await run(() => apiJson("/boostcamp/status"), "");
  checkingStatus.value = false;
});
</script>

<template>
  <section id="boostcamp" class="dashboard-panel dashboard-inset">
    <h2>Boostcamp connection</h2>
    <LoadingSkeleton v-if="checkingStatus" layout="form" :count="2" label="Loading Boostcamp connection…" />
    <form v-else class="boostcamp-auth" @submit.prevent="saveBoostcamp">
      <label>Boostcamp email<input v-model="email" type="email" maxlength="254" autocomplete="off" required></label>
      <label>Boostcamp password<input v-model="password" type="password" maxlength="1024" autocomplete="off" required></label>
      <div class="actions">
        <button :disabled="busy">{{ status?.boostcampConnected ? "Reconnect Boostcamp" : "Connect Boostcamp" }}</button>
        <button v-if="status?.boostcampConnected" type="button" :disabled="busy" @click="run(() => apiJson('/boostcamp/connection', { method: 'DELETE' }), 'Boostcamp disconnected.')">Disconnect Boostcamp</button>
      </div>
    </form>
    <p v-if="message && !scheduleAction" role="status">{{ message }}</p>
  </section>
  <section id="training-sync" class="dashboard-panel dashboard-inset">
    <div class="dashboard-heading">
      <h2>Training sync</h2>
      <a :href="statusHref || '/training#settings'">View sync status</a>
    </div>
    <LoadingSkeleton v-if="checkingStatus" layout="form" :count="1" label="Loading sync schedule…" />
    <form v-else @submit.prevent="saveSchedule">
      <label>Automatic sync interval (minutes)
        <input v-model.number="intervalMinutes" type="number" min="20" step="1" inputmode="numeric" required>
        <small>Minimum 20 minutes. Applies when both services are connected.</small>
      </label>
      <div class="actions"><button :disabled="busy">Save interval</button></div>
    </form>
    <p v-if="message && scheduleAction" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.boostcamp-auth { max-width: none; }
@media (min-width: 760px) {
  .boostcamp-auth { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .boostcamp-auth .actions { grid-column: 1 / -1; }
}
</style>
