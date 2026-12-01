<script setup lang="ts">
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import type { AdminUser, InviteRecord, ModuleGrants } from "../../shared/types";
import DeleteAccountDialog from "./DeleteAccountDialog.vue";

const managedModules = [
  ["files", "Files"],
  ["boostcamp", "Activity"],
  ["nutrition", "Nutrition"],
  ["weight", "Body"],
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

      <section class="admin-create dashboard-panel dashboard-inset">
        <header class="admin-section-heading">
          <h2>Create invite</h2>
          <p>Choose the modules this link grants. Access can be changed later.</p>
        </header>
        <form @submit.prevent="createInvite">
          <fieldset class="admin-module-fieldset">
            <legend>Module access</legend>
            <div class="admin-module-options">
              <label v-for="[key, label] in managedModules" :key="key" class="check">
                <input v-model="inviteForm.modules[key]" type="checkbox" :disabled="busy">{{ label }}
              </label>
            </div>
          </fieldset>
          <div class="admin-invite-fields">
            <label>Maximum uses<input v-model.number="inviteForm.maxUses" type="number" min="1" max="100" required :disabled="busy"></label>
            <label>Expires in
              <select v-model.number="inviteForm.expiresIn" :disabled="busy">
                <option :value="86400">1 day</option>
                <option :value="604800">7 days</option>
                <option :value="2592000">30 days</option>
              </select>
            </label>
          </div>
          <button class="dashboard-primary" :disabled="busy">Create invite</button>
        </form>
        <div v-if="inviteUrl" class="admin-issued-invite">
          <small>Shown once · copy this link now</small>
          <a class="invite-link" :href="inviteUrl">{{ inviteUrl }}</a>
        </div>
      </section>

      <section class="admin-invites dashboard-panel dashboard-inset">
        <header class="admin-section-heading">
          <h2>Active invites</h2>
          <p>Links that can still be used to create an account.</p>
        </header>
        <LoadingSkeleton v-if="loading" :count="2" label="Loading invites…" />
        <div v-if="invites.length" class="admin-group">
          <div v-for="invite in invites" :key="invite.id" class="row invite-row">
            <span>
              <strong>{{ invite.use_count }}/{{ invite.max_uses }} used</strong>
              <small>Expires {{ new Date(invite.expires_at).toLocaleString() }}</small>
              <small>{{ managedModules.filter(([key]) => invite[key]).map(([, label]) => label).join(" · ") || "No app access" }}{{ invite.revoked_at ? ' · revoked' : '' }}</small>
            </span>
            <button v-if="!invite.revoked_at" class="danger" type="button" :disabled="busy" @click="revokeInvite(invite.id)">Revoke</button>
          </div>
        </div>
        <p v-if="loaded && !invites.length" class="admin-empty">No active invites.</p>
      </section>

      <section class="admin-users dashboard-panel dashboard-inset">
        <header class="admin-section-heading">
          <h2>Users</h2>
          <p>Manage module access and account sessions.</p>
        </header>
        <LoadingSkeleton v-if="loading" label="Loading users…" />
        <div v-if="users.length" class="admin-group">
          <div v-for="user in users" :key="user.id" class="admin-user">
            <div class="user-heading">
              <strong>{{ user.name }}</strong>
              <span class="muted">{{ user.email }}</span>
              <small>{{ user.emailVerified ? 'Verified' : 'Unverified' }}{{ user.role === 'admin' ? ' · Admin' : '' }}</small>
            </div>
            <div class="admin-user-controls">
              <div class="admin-access">
                <div class="admin-permissions" role="group" :aria-label="'Module access for ' + user.name">
                  <label v-for="[key, label] in managedModules" :key="key" class="check">
                    <input v-model="user.modules[key]" type="checkbox" :disabled="user.role === 'admin' || busy">{{ label }}
                  </label>
                </div>
                <button v-if="user.role !== 'admin'" type="button" :disabled="busy" @click="saveModules(user)">Save access</button>
              </div>
              <div class="admin-account-actions">
                <button type="button" class="danger" :disabled="busy || !user.sessionCount" @click="revokeSessions(user)">Sign out everywhere ({{ user.sessionCount }})</button>
                <button v-if="user.canDelete" type="button" class="danger" :disabled="busy" @click="deleting = user">Delete account</button>
              </div>
            </div>
          </div>
        </div>
        <p v-if="loaded && !users.length" class="admin-empty">No users found.</p>
      </section>
      <DeleteAccountDialog v-if="deleting" :email="deleting.email" :target-id="deleting.id" @close="deleting = undefined" @deleted="accountDeleted" />
    </div>
  </main>
</template>

<style scoped>
.admin-page .page-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--dashboard-gap);
  align-items: start;
}
.admin-page .page-body > .dashboard-inset {
  display: grid;
  align-content: start;
  gap: 14px;
  min-width: 0;
  margin: 0;
  padding: var(--dashboard-panel-padding);
}
.admin-section-heading { display: grid; gap: 5px; }
.admin-section-heading :is(h2, p) { margin: 0; }
.admin-section-heading p { font-size: .85rem; line-height: 1.45; }
.admin-page .admin-create form { max-width: none; min-width: 0; gap: 14px; }
.admin-page .admin-module-fieldset { border: 0; padding: 0; min-width: 0; }
.admin-module-fieldset legend { padding: 0; margin-bottom: 6px; font-size: .85rem; }
.admin-module-options, .admin-group {
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  overflow: hidden;
  min-width: 0;
}
.admin-module-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.admin-page .admin-module-options .check {
  min-height: 44px;
  margin: 0;
  padding: 10px 12px;
}
.admin-module-options .check:nth-child(n+3) { border-top: 1px solid var(--line); }
.admin-module-options .check:nth-child(even) { border-left: 1px solid var(--line); }
.admin-invite-fields { display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.admin-invite-fields :is(input, select) { min-width: 0; width: 100%; }
.admin-issued-invite { display: grid; gap: 5px; border-top: 1px solid var(--line); padding-top: 12px; }
.invite-link { overflow-wrap: anywhere; }
.admin-issued-invite small, .user-heading small { color: var(--muted); font-size: .82rem; }
.admin-empty { margin: 0; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--control-radius); font-size: .9rem; }
.admin-page .invite-row { padding: 12px 14px; align-items: center; }
.invite-row + .invite-row { border-top: 1px solid var(--line); }
.invite-row > span { min-width: 0; overflow-wrap: anywhere; }
.invite-row small { margin-top: 4px; font-size: .82rem; }
.admin-page .admin-user {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 14px;
  padding: 14px;
  border-top: 0;
}
.admin-page .admin-user + .admin-user { border-top: 1px solid var(--line); }
.admin-page .user-heading { display: grid; min-width: 0; margin: 0; gap: 4px; overflow-wrap: anywhere; }
.user-heading > .muted { font-size: .85rem; }
.admin-user-controls { display: grid; min-width: 0; gap: 10px; }
.admin-access, .admin-account-actions, .admin-permissions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.admin-page .admin-permissions .check { min-height: 32px; }
.admin-account-actions { padding-top: 10px; border-top: 1px solid var(--line); }
.admin-page .admin-user button { max-width: 100%; white-space: normal; font-size: .85rem; }
@media (min-width: 1000px) {
  .admin-page .page-body { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .admin-page .page-body > :is(.status, .admin-users) { grid-column: 1 / -1; }
  .admin-page .admin-user { grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr); gap: 24px; }
}
@media (max-width: 400px) {
  .admin-invite-fields { grid-template-columns: minmax(0, 1fr); }
}
</style>
