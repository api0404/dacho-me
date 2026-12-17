<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { appUser, appGrants } from "../../shared/mobile/access";
import WidgetStudio from "./WidgetStudio.vue";
import { apiJson } from "../../shared/api";
type Credential = { id: string; label: string; scope: string; createdAt: string; expiresAt: string; revokedAt: string | null; developmentEnabled?: boolean };
const credentials = ref<Credential[]>([]);
const label = ref("iPhone");
const scope = ref("");
const available = computed(()=>[
  {id:"nutrition",name:"Nutrition",module:"nutrition"},
  {id:"gym-occupancy",name:"Gym Occupancy",module:"boostcamp"},
  {id:"next-workout",name:"Next Workout",module:"boostcamp"},
  {id:"body-weight",name:"Body Weight",module:"weight"},
].filter(item=>appUser.value?.role==="admin"||appGrants.value?.[item.module as "nutrition"|"boostcamp"|"weight"]));
const selectedScope = computed(()=>scope.value||available.value[0]?.id||"");
const token = ref("");
const busy = ref(false);
const error = ref("");
const notice = ref("");
function failure(value: unknown) { error.value = value instanceof Error ? value.message : "Request failed."; }
async function refresh() {
  credentials.value = (await apiJson<{ credentials: Credential[] }>("/widgets/tokens", { cache: "no-store" })).credentials;
}
async function load() { try { await refresh(); } catch (e) { failure(e); } }
async function create() {
  if (busy.value || !label.value.trim() || !selectedScope.value) return;
  busy.value = true; error.value = ""; notice.value = ""; token.value = "";
  try {
    const result = await apiJson<{ credential: Credential; token: string }>("/widgets/tokens", { method:"POST", body:JSON.stringify({ label:label.value.trim(),scope:"widgets:"+selectedScope.value }) });
    token.value = result.token;
    await refresh();
  } catch (e) { failure(e); } finally { busy.value = false; }
}
async function revoke(credential: Credential) {
  if (busy.value || !confirm("Revoke this widget token?")) return;
  busy.value = true; error.value = ""; notice.value = ""; token.value = "";
  try { await apiJson("/widgets/tokens/"+credential.id,{method:"DELETE"}); await refresh(); }
  catch(e) { failure(e); } finally { busy.value=false; }
}
async function toggleDevelopment(credential: Credential) {
  const enabled = !credential.developmentEnabled;
  if (busy.value || !confirm(enabled ? "Allow published JavaScript to run on this device using the Development loader? Enable only for your own trusted device." : "Disable development code on this device?")) return;
  busy.value = true; error.value = "";
  try { await apiJson("/widgets/studio/devices/"+credential.id,{method:"PUT",body:JSON.stringify({enabled,confirm:true})}); await refresh(); }
  catch(e) { failure(e); } finally { busy.value=false; }
}
async function copyToken() {
  try { await navigator.clipboard.writeText(token.value); notice.value = "Token copied. Paste it into Scriptable."; }
  catch { notice.value = "Select and copy the token manually."; }
}
const date = (value: string) => new Date(value).toLocaleDateString();
onMounted(load);
</script>
<template>
  <div class="dashboard-stack">
    <WidgetStudio v-if="appUser?.role === 'admin'" />
    <section v-if="appUser?.role !== 'admin'" class="dashboard-panel dashboard-inset">
      <h2>Widget library</h2>
      <p class="muted">Import a script into Scriptable, create its scoped token, run the script to set up, and add it to your Home Screen.</p>
      <a v-for="item in available" :key="item.id" :href="'/api/widgets/download/'+item.id+'.js'" download>{{ item.name }}</a>
    </section>
    <section class="dashboard-panel dashboard-inset">
      <h2>Devices &amp; credentials</h2>
      <p class="muted">Install Scriptable, create a token for the device and keep it private. Tokens expire after 90 days. Development access is separate from stable widget access.</p>
      <form class="dashboard-stack" @submit.prevent="create">
        <label>Device label <input v-model="label" maxlength="80" required autocomplete="off" /></label>
        <label>Widget <select v-model="scope"><option value="">Select widget ({{ available[0]?.name }})</option><option v-for="item in available" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
        <button type="submit" :disabled="busy || !label.trim() || !selectedScope">Create token</button>
      </form>
      <div v-if="token" class="dashboard-stack">
        <p>Copy this token now. It cannot be retrieved again.</p>
        <input :value="token" readonly aria-label="New widget token" autocomplete="off" />
        <button type="button" @click="copyToken">Copy token</button>
        <button type="button" @click="token=''; notice=''">Hide token</button>
      </div>
      <p v-if="notice" role="status">{{ notice }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="!credentials.length" class="muted">No widget credentials.</p>
      <div v-for="credential in credentials" :key="credential.id" class="dashboard-stack">
        <div><strong>{{ credential.label }}</strong> · {{ credential.scope.replace("widgets:","") }} · <small class="muted">{{ credential.revokedAt ? 'Revoked' : Date.parse(credential.expiresAt)<=Date.now() ? 'Expired' : 'Expires '+date(credential.expiresAt) }}</small></div>
        <button v-if="appUser?.role === 'admin' && !credential.revokedAt && Date.parse(credential.expiresAt)>Date.now()" type="button" :disabled="busy" @click="toggleDevelopment(credential)">{{ credential.developmentEnabled ? "Disable development" : "Enable development" }}</button>
        <button v-if="!credential.revokedAt && Date.parse(credential.expiresAt)>Date.now()" type="button" :disabled="busy" @click="revoke(credential)">Revoke token</button>
      </div>
    </section>
  </div>
</template>
