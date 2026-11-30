<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import type { AdminUser, InviteRecord, ModuleGrants } from "../../shared/types";
import DeleteAccountDialog from "./DeleteAccountDialog.vue";
import "./account.css";

const managedModules = [
  ["files", "Files"],
  ["boostcamp", "Training"],
  ["nutrition", "Nutrition"],
  ["weight", "Weight"],
] as const;
const users = ref<AdminUser[]>([]);
const deleting = ref<AdminUser>();
function accountDeleted() {
  const target = deleting.value;
  if (!target) return;
  users.value = users.value.filter(user => user.id !== target.id);
  deleting.value = undefined;
  status.value = "Account deleted for " + target.email + ".";
}
const invites = ref<InviteRecord[]>([]);
const inviteForm = ref({ maxUses: 1, expiresIn: 604800, modules: { files: true, boostcamp: false, nutrition: false, weight: false } });
const inviteUrl = ref("");
const status = ref("");
const busy = ref(false);
const loading = ref(true);
const loaded = ref(false);

async function refresh() {
  const [userData, inviteData] = await Promise.all([
    apiJson<{ users: AdminUser[] }>("/admin/users"),
    apiJson<{ invites: InviteRecord[] }>("/admin/invites"),
  ]);
  users.value = userData.users;
  const now = Date.now();
  invites.value = inviteData.invites.filter(invite =>
    !invite.revoked_at && invite.expires_at > now && invite.use_count < invite.max_uses,
  );
  loaded.value = true;
}
const run = async (action: () => Promise<void>, done: string) => {
  busy.value = true;
  status.value = "Working…";
  try { await action(); status.value = done; }
  catch (error) { status.value = error instanceof Error ? error.message : "Request failed."; }
  finally { busy.value = false; }
};
const createInvite = () => run(async () => {
  const data = await apiJson<{ invite: { url: string } }>("/admin/invites", { method: "POST", body: JSON.stringify(inviteForm.value) });
  inviteUrl.value = data.invite.url;
  await refresh();
}, "Invite created. Copy the link now; it will not be shown again.");
const revokeInvite = (id: string) => {
  if (!confirm("Revoke this invite link?")) return;
  void run(async () => { await apiJson(`/admin/invites/${id}`, { method: "DELETE" }); await refresh(); }, "Invite revoked.");
};
const saveModules = (user: AdminUser) => run(async () => {
  const result = await apiJson<{ modules: ModuleGrants }>(`/admin/users/${encodeURIComponent(user.id)}/modules`, {
    method: "PATCH", body: JSON.stringify(Object.fromEntries(managedModules.map(([key]) => [key, user.modules[key]]))),
  });
  user.modules = result.modules;
}, `Access updated for ${user.name}.`);
const revokeSessions = (user: AdminUser) => {
  if (!confirm(`Sign ${user.name} out on every device?`)) return;
  void run(async () => {
    await apiJson(`/admin/users/${encodeURIComponent(user.id)}/sessions`, { method: "DELETE" });
    await refresh();
  }, `Sessions revoked for ${user.name}.`);
};

onMounted(async () => {
  document.title = "Admin";
  try {
    await refresh();
  } catch (error) {
    status.value = error instanceof Error ? error.message : "Could not load admin data.";
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <main class="account-page admin-page dashboard-page page-grid site-frame">
    <PageHeader title="Admin" subtitle="Invites and user access." />
    <div class="page-body dashboard-stack">
      <InlineNotice v-if="status" class="status">{{ status }}</InlineNotice>
      <section class="dashboard-panel dashboard-inset"><h2>Create invite</h2><p class="muted">Choose the modules this link grants. Access can be changed later.</p>
        <form @submit.prevent="createInvite">
          <fieldset><legend>Module access</legend>
            <label v-for="[key, label] in managedModules" :key="key" class="check">
              <input v-model="inviteForm.modules[key]" type="checkbox">{{ label }}
            </label>
          </fieldset>
          <label>Maximum uses<input v-model.number="inviteForm.maxUses" type="number" min="1" max="100" required></label>
          <label>Expires in<select v-model.number="inviteForm.expiresIn"><option :value="86400">1 day</option><option :value="604800">7 days</option><option :value="2592000">30 days</option></select></label>
          <button class="dashboard-primary" :disabled="busy">Create invite</button>
        </form>
        <p v-if="inviteUrl" class="invite-link">Shown once: <a :href="inviteUrl">{{ inviteUrl }}</a></p>
      </section>
      <section class="admin-invites dashboard-panel dashboard-inset"><h2>Active invites</h2>
        <LoadingSkeleton v-if="loading" :count="2" label="Loading invites…" />
        <div v-for="invite in invites" :key="invite.id" class="row invite-row"><span>{{ invite.use_count }}/{{ invite.max_uses }} used · expires {{ new Date(invite.expires_at).toLocaleString() }}<small>{{ managedModules.filter(([key]) => invite[key]).map(([, label]) => label).join(" · ") || "No app access" }}{{ invite.revoked_at ? ' · revoked' : '' }}</small></span><button v-if="!invite.revoked_at" class="danger" type="button" :disabled="busy" @click="revokeInvite(invite.id)">Revoke</button></div>
        <p v-if="loaded && !invites.length" class="muted">No active invites.</p>
      </section>
      <section class="admin-users dashboard-panel dashboard-inset"><h2>Users</h2>
        <LoadingSkeleton v-if="loading" label="Loading users…" />
        <div v-for="user in users" :key="user.id" class="admin-user"><div class="user-heading"><strong>{{ user.name }}</strong><span class="muted">{{ user.email }} · {{ user.emailVerified ? 'verified' : 'unverified' }}{{ user.role === 'admin' ? ' · admin' : '' }}</span></div><div class="actions"><label v-for="[key, label] in managedModules" :key="key" class="check"><input v-model="user.modules[key]" type="checkbox" :disabled="user.role === 'admin' || busy">{{ label }}</label><button v-if="user.role !== 'admin'" type="button" :disabled="busy" @click="saveModules(user)">Save access</button><button type="button" class="danger" :disabled="busy || !user.sessionCount" @click="revokeSessions(user)">Sign out everywhere ({{ user.sessionCount }})</button><button v-if="user.canDelete" type="button" class="danger" :disabled="busy" @click="deleting = user">Delete account</button></div></div>
        <p v-if="loaded && !users.length" class="muted">No users found.</p>
      </section>
      <DeleteAccountDialog v-if="deleting" :email="deleting.email" :target-id="deleting.id" @close="deleting = undefined" @deleted="accountDeleted" />
    </div>
  </main>
</template>
