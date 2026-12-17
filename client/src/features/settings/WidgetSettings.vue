<script setup lang="ts">
import { onMounted, ref } from "vue";
import { appUser } from "../../shared/mobile/access";
import WidgetStudio from "./WidgetStudio.vue";
import { apiJson } from "../../shared/api";
type Credential = { id: string; label: string; widget: string; approvedBindings:unknown[]; createdAt: string; expiresAt: string; revokedAt: string | null; developmentEnabled?: boolean };
const credentials = ref<Credential[]>([]);
const widgets=ref<{widget:string;name:string;builtIn:boolean;configuration:{bindings:unknown[]}}[]>([]);
const selectedWidget=ref("");
const label = ref("iPhone");
const token = ref("");
const busy = ref(false);
const error = ref("");
const notice = ref("");
function failure(value: unknown) { error.value = value instanceof Error ? value.message : "Request failed."; }
async function refresh() {
  widgets.value=(await apiJson<{widgets:typeof widgets.value}>("/widgets/library",{cache:"no-store"})).widgets;
  if(!widgets.value.some(w=>w.widget===selectedWidget.value))selectedWidget.value=widgets.value[0]?.widget??"";
  credentials.value = (await apiJson<{ credentials: Credential[] }>("/widgets/tokens", { cache: "no-store" })).credentials;
}
async function load() { try { await refresh(); } catch (e) { failure(e); } }
async function create() {
  const widget=widgets.value.find(w=>w.widget===selectedWidget.value);
  if (busy.value || !label.value.trim() || !widget || !confirm("Allow this device to read these exact widget bindings?\n"+JSON.stringify(widget.configuration.bindings,null,2))) return;
  busy.value = true; error.value = ""; notice.value = ""; token.value = "";
  try {
    const result = await apiJson<{ credential: Credential; token: string }>("/widgets/tokens", { method:"POST", body:JSON.stringify({ label:label.value.trim(),widget:widget.widget,bindings:widget.configuration.bindings,confirm:true }) });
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
async function approveBindings(credential:Credential){
  const widget=widgets.value.find(w=>w.widget===credential.widget);
  if(busy.value||!widget||!confirm("Approve these exact data bindings for this device?\n"+JSON.stringify(widget.configuration.bindings,null,2)))return;
  busy.value=true;error.value="";
  try{await apiJson("/widgets/tokens/"+credential.id+"/bindings",{method:"PUT",body:JSON.stringify({bindings:widget.configuration.bindings,confirm:true})});await refresh();notice.value="Device data access updated.";}
  catch(e){failure(e);}finally{busy.value=false;}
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
      <h2>Widget library</h2><p class="muted">Download a script, create a token for that widget, and import it into Scriptable.</p>
      <a v-for="item in widgets.filter(w=>w.builtIn)" :key="item.widget" :href="'/api/widgets/download/'+item.widget+'.js'" download>{{item.name}}</a>
    </section>
    <section class="dashboard-panel dashboard-inset">
      <h2>Devices &amp; credentials</h2>
      <button type="button" :disabled="busy" @click="load">Reload devices and widgets</button>
      <p class="muted">Install Scriptable, create a token for the device and keep it private. Tokens expire after 90 days. Development access is separate from stable widget access.</p>
      <form class="dashboard-stack" @submit.prevent="create">
        <label>Device label <input v-model="label" maxlength="80" required autocomplete="off" /></label>
        <label>Widget <select v-model="selectedWidget"><option v-for="item in widgets" :key="item.widget" :value="item.widget">{{item.name}}</option></select></label>
        <p class="muted">Approved bindings: {{widgets.find(w=>w.widget===selectedWidget)?.configuration.bindings.length??0}}</p>
        <button type="submit" :disabled="busy || !label.trim() || !selectedWidget">Create token</button>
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
        <div><strong>{{ credential.label }}</strong> · {{credential.widget}} · <small class="muted">{{ credential.revokedAt ? 'Revoked' : Date.parse(credential.expiresAt)<=Date.now() ? 'Expired' : 'Expires '+date(credential.expiresAt) }}</small></div>
        <button v-if="appUser?.role === 'admin' && !credential.revokedAt && Date.parse(credential.expiresAt)>Date.now()" type="button" :disabled="busy" @click="toggleDevelopment(credential)">{{ credential.developmentEnabled ? "Disable development" : "Enable development" }}</button>
        <button v-if="!credential.revokedAt && Date.parse(credential.expiresAt)>Date.now()" type="button" :disabled="busy" @click="approveBindings(credential)">Approve current bindings</button>
        <button v-if="!credential.revokedAt && Date.parse(credential.expiresAt)>Date.now()" type="button" :disabled="busy" @click="revoke(credential)">Revoke token</button>
      </div>
    </section>
  </div>
</template>
