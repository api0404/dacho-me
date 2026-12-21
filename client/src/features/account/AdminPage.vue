<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { apiJson } from "../../shared/api";
import type { AdminUser, InviteRecord, ModuleGrants } from "../../shared/types";
import GymOccupancyAdmin from "./GymOccupancyAdmin.vue";
import DeleteAccountDialog from "./DeleteAccountDialog.vue";

const managedModules = [
  ["files", "Files", "Upload and share files"],
  ["boostcamp", "Activity", "Training and daily movement"],
  ["nutrition", "Nutrition", "Food and calorie tracking"],
  ["weight", "Body", "Weight and body measurements"],
  ["places", "Places", "Private location history and visits"],
  [
    "digital_activity",
    "Digital Activity",
    "Private opt-in computer usage tracking",
  ],
  ["journal", "Journal", "Private reflections and subjective metrics"],
] as const;
const initialModules = (): ModuleGrants => ({
  files: true,
  boostcamp: false,
  nutrition: false,
  weight: false,
  places: false,
  digital_activity: false,
  journal: false,
});
const initialInvite = () => ({
  maxUses: 1,
  expiresIn: 604800,
  modules: initialModules(),
});
const users = ref<AdminUser[]>([]);
const failedAvatars = ref(new Set<string>());
const invites = ref<InviteRecord[]>([]);
const inviteForm = ref(initialInvite());
const inviteUrl = ref("");
const inviteLink = ref<HTMLInputElement>();
const inviteDialog = ref<HTMLDialogElement>();
const userDialog = ref<HTMLDialogElement>();
const activeDialog = ref<"invite" | "user">();
const selectedId = ref<string>();
const selected = computed(() =>
  users.value.find((user) => user.id === selectedId.value),
);
const draft = ref<ModuleGrants>(initialModules());
const changed = computed(
  () =>
    !!selected.value &&
    managedModules.some(
      ([key]) => draft.value[key] !== selected.value?.modules[key],
    ),
);
const deleting = ref<AdminUser>();
const status = ref("");
const failed = ref(false);
const busy = ref(false);
const loading = ref(true);
const loaded = ref(false);
const adminCount = computed(
  () => users.value.filter((user) => user.role === "admin").length,
);

function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}
function grants(modules: ModuleGrants) {
  return managedModules
    .filter(([key]) => modules[key])
    .map(([, label]) => label);
}
function inviteGrants(invite: InviteRecord) {
  return managedModules
    .filter(([key]) => invite[key])
    .map(([, label]) => label);
}
function clearStatus() {
  status.value = "";
  failed.value = false;
}
async function refresh() {
  const [userData, inviteData] = await Promise.all([
    apiJson<{ users: AdminUser[] }>("/admin/users"),
    apiJson<{ invites: InviteRecord[] }>("/admin/invites"),
  ]);
  failedAvatars.value.clear();
  users.value = userData.users;
  const now = Date.now();
  invites.value = inviteData.invites.filter(
    (invite) =>
      !invite.revoked_at &&
      invite.expires_at > now &&
      invite.use_count < invite.max_uses,
  );
  loaded.value = true;
}
async function run(action: () => Promise<void>, done: string) {
  if (busy.value) return false;
  busy.value = true;
  clearStatus();
  try {
    await action();
    status.value = done;
    return true;
  } catch (error) {
    status.value = error instanceof Error ? error.message : "Request failed.";
    failed.value = true;
    return false;
  } finally {
    busy.value = false;
  }
}
async function openInvite() {
  if (busy.value) return;
  clearStatus();
  inviteForm.value = initialInvite();
  inviteUrl.value = "";
  activeDialog.value = "invite";
  await nextTick();
  inviteDialog.value?.showModal();
}
async function openUser(user: AdminUser) {
  if (busy.value) return;
  clearStatus();
  selectedId.value = user.id;
  draft.value = { ...initialModules(), ...user.modules };
  activeDialog.value = "user";
  await nextTick();
  userDialog.value?.showModal();
}
function closeInvite() {
  if (busy.value) return;
  if (inviteUrl.value && !failed.value) clearStatus();
  inviteUrl.value = "";
  activeDialog.value = undefined;
  inviteDialog.value?.close();
}
function closeUser() {
  if (busy.value) return;
  activeDialog.value = undefined;
  selectedId.value = undefined;
  userDialog.value?.close();
}
function cancelDialog(event: Event, type: "invite" | "user") {
  event.preventDefault();
  if (type === "invite") closeInvite();
  else closeUser();
}
async function createInvite() {
  if (inviteUrl.value) return;
  await run(async () => {
    const data = await apiJson<{ invite: { url: string } }>("/admin/invites", {
      method: "POST",
      body: JSON.stringify(inviteForm.value),
    });
    inviteUrl.value = data.invite.url;
    await refresh();
  }, "Invite created. Copy the link now; it will not be shown again.");
  if (inviteUrl.value) {
    await nextTick();
    inviteLink.value?.focus();
    inviteLink.value?.select();
  }
}
async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteUrl.value);
    status.value = "Invite link copied.";
    failed.value = false;
  } catch {
    inviteLink.value?.focus();
    inviteLink.value?.select();
    status.value = "Select and copy the link manually.";
  }
}
function revokeInvite(id: string) {
  if (!confirm("Revoke this invite link?")) return;
  void run(async () => {
    await apiJson(`/admin/invites/${id}`, { method: "DELETE" });
    await refresh();
  }, "Invite revoked.");
}
async function saveModules() {
  const user = selected.value;
  if (!user || user.role === "admin" || !changed.value) return;
  const ok = await run(async () => {
    const result = await apiJson<{ modules: ModuleGrants }>(
      `/admin/users/${encodeURIComponent(user.id)}/modules`,
      {
        method: "PATCH",
        body: JSON.stringify(
          Object.fromEntries(
            managedModules.map(([key]) => [key, draft.value[key]]),
          ),
        ),
      },
    );
    user.modules = result.modules;
  }, `Access updated for ${user.name}.`);
  if (ok) closeUser();
}
function revokeSessions(user: AdminUser) {
  if (!confirm(`Sign ${user.name} out on every device?`)) return;
  void run(async () => {
    await apiJson(`/admin/users/${encodeURIComponent(user.id)}/sessions`, {
      method: "DELETE",
    });
    await refresh();
  }, `Sessions revoked for ${user.name}.`);
}
function requestDeletion(user: AdminUser) {
  closeUser();
  deleting.value = user;
}
function accountDeleted() {
  const target = deleting.value;
  if (!target) return;
  users.value = users.value.filter((user) => user.id !== target.id);
  deleting.value = undefined;
  failed.value = false;
  status.value = "Account deleted for " + target.email + ".";
}
onMounted(async () => {
  try {
    await refresh();
  } catch (error) {
    failed.value = true;
    status.value =
      error instanceof Error ? error.message : "Could not load admin data.";
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <main class="account-page admin-page dashboard-page page-grid site-frame">
    <PageHeader title="Admin" subtitle="Invites and user access." />
    <div class="page-body dashboard-stack">
      <InlineNotice
        v-if="status && !activeDialog"
        :tone="failed ? 'error' : 'neutral'"
        >{{ status }}</InlineNotice
      >
      <GymOccupancyAdmin />

      <section
        class="admin-directory dashboard-panel"
        aria-labelledby="admin-users-title"
      >
        <header class="admin-section-header page-toolbar">
          <div>
            <h2 id="admin-users-title">Users</h2>
            <p v-if="loaded">
              {{ users.length }}
              {{ users.length === 1 ? "account" : "accounts" }} ·
              {{ adminCount }}
              {{ adminCount === 1 ? "administrator" : "administrators" }}
            </p>
          </div>
          <button
            type="button"
            class="dashboard-primary admin-new"
            :disabled="busy || loading"
            @click="openInvite"
          >
            <AppIcon name="add" :size="17" /> Invite user
          </button>
        </header>
        <div v-if="loading" class="admin-loading">
          <LoadingSkeleton label="Loading users…" />
        </div>
        <div v-if="users.length" class="admin-directory-list">
          <div class="admin-table-heading admin-columns" aria-hidden="true">
            <span>Account</span><span>Module access</span><span>Sessions</span
            ><span></span>
          </div>
          <div
            v-for="user in users"
            :key="user.id"
            class="admin-user admin-columns"
          >
            <div class="admin-identity">
              <span class="admin-avatar" aria-hidden="true">
                <img
                  v-if="user.image && !failedAvatars.has(user.id)"
                  :src="user.image"
                  alt=""
                  @error="failedAvatars.add(user.id)"
                />
                <span v-else>{{ initials(user.name) }}</span>
              </span>
              <div class="admin-identity-text">
                <div class="admin-name">
                  <strong>{{ user.name }}</strong><span
                    v-if="user.role === 'admin'"
                    class="admin-role"
                    >Admin</span
                  >
                </div>
                <small>{{ user.email }}</small>
                <small v-if="!user.emailVerified" class="admin-unverified"
                  >Email unverified</small
                >
              </div>
            </div>
            <div class="admin-module-summary">
              <span v-for="label in grants(user.modules)" :key="label">{{
                label
              }}</span>
              <small v-if="!grants(user.modules).length">No access</small>
            </div>
            <div class="admin-session-count">
              <span>{{ user.sessionCount ?? 0 }}</span><small
                class="admin-mobile-label"
              >
                sessions</small
              >
            </div>
            <button
              type="button"
              class="admin-manage"
              :disabled="busy"
              :aria-label="'Manage ' + user.name"
              @click="openUser(user)"
            >
              Manage <AppIcon name="right" :size="15" />
            </button>
          </div>
        </div>
        <p v-if="loaded && !users.length" class="admin-empty">
          No users found.
        </p>
      </section>

      <section
        class="admin-invites dashboard-panel"
        aria-labelledby="admin-invites-title"
      >
        <header class="admin-section-header page-toolbar">
          <div>
            <h2 id="admin-invites-title">Active invites</h2>
            <p v-if="loaded">
              {{ invites.length }}
              {{ invites.length === 1 ? "link" : "links" }} available to use
            </p>
          </div>
        </header>
        <div v-if="loading" class="admin-loading">
          <LoadingSkeleton :count="2" label="Loading invites…" />
        </div>
        <div v-for="invite in invites" :key="invite.id" class="invite-row">
          <div>
            <strong>{{ invite.use_count }} / {{ invite.max_uses }} used</strong
            ><small
              >Expires {{ new Date(invite.expires_at).toLocaleString() }}</small
            >
          </div>
          <div class="admin-module-summary">
            <span v-for="label in inviteGrants(invite)" :key="label">{{
              label
            }}</span><small v-if="!inviteGrants(invite).length"
              >No app access</small
            >
          </div>
          <button
            class="danger"
            type="button"
            :disabled="busy"
            @click="revokeInvite(invite.id)"
          >
            Revoke
          </button>
        </div>
        <p v-if="loaded && !invites.length" class="admin-empty">
          No active invites.
        </p>
      </section>

      <dialog
        ref="inviteDialog"
        class="site-dialog admin-dialog"
        aria-labelledby="admin-invite-title"
        @cancel="cancelDialog($event, 'invite')"
      >
        <div class="admin-dialog-content">
          <header class="admin-dialog-heading">
            <div>
              <h2 id="admin-invite-title">
                {{ inviteUrl ? "Invite ready" : "Invite a user" }}
              </h2>
              <p>
                {{
                  inviteUrl
                    ? "Share this link with the person you want to invite."
                    : "Choose the access and lifetime of the invitation."
                }}
              </p>
            </div>
            <button
              type="button"
              class="admin-close"
              aria-label="Close invite"
              :disabled="busy"
              @click="closeInvite"
            >
              <AppIcon name="close" :size="20" />
            </button>
          </header>
          <InlineNotice
            v-if="status && activeDialog === 'invite'"
            :tone="failed ? 'error' : 'neutral'"
            >{{ status }}</InlineNotice
          >
          <form v-if="!inviteUrl" @submit.prevent="createInvite">
            <fieldset class="admin-module-fieldset">
              <legend>Module access</legend>
              <label
                v-for="[key, label, description] in managedModules"
                :key="key"
                class="admin-option check"
              >
                <span
                  ><strong>{{ label }}</strong
                  ><small>{{ description }}</small></span
                ><input
                  v-model="inviteForm.modules[key]"
                  type="checkbox"
                  :aria-label="label"
                  :disabled="busy"
                />
              </label>
            </fieldset>
            <div class="admin-invite-fields">
              <label
                >Maximum uses<input
                  v-model.number="inviteForm.maxUses"
                  type="number"
                  min="1"
                  max="100"
                  required
                  :disabled="busy"
              /></label>
              <label
                >Expires in<select
                  v-model.number="inviteForm.expiresIn"
                  :disabled="busy"
                >
                  <option :value="86400">1 day</option>
                  <option :value="604800">7 days</option>
                  <option :value="2592000">30 days</option>
                </select></label
              >
            </div>
            <footer class="admin-dialog-footer">
              <button type="button" :disabled="busy" @click="closeInvite">
                Cancel</button
              ><button type="submit" class="dashboard-primary" :disabled="busy">
                {{ busy ? "Creating…" : "Create invite" }}
              </button>
            </footer>
          </form>
          <div v-else class="admin-issued-invite">
            <label
              >Invite link<input
                ref="inviteLink"
                :value="inviteUrl"
                readonly
                @focus="inviteLink?.select()"
            /></label>
            <footer class="admin-dialog-footer">
              <button type="button" @click="closeInvite">Done</button
              ><button
                type="button"
                class="dashboard-primary admin-new"
                @click="copyInvite"
              >
                <AppIcon name="copy" :size="16" /> Copy link
              </button>
            </footer>
          </div>
        </div>
      </dialog>

      <dialog
        ref="userDialog"
        class="site-dialog admin-dialog"
        aria-labelledby="admin-user-title"
        @cancel="cancelDialog($event, 'user')"
      >
        <div v-if="selected" class="admin-dialog-content">
          <header class="admin-dialog-heading">
            <div>
              <h2 id="admin-user-title">Manage {{ selected.name }}</h2>
              <p>
                {{ selected.email }} ·
                {{ selected.emailVerified ? "Verified" : "Unverified"
                }}{{ selected.role === "admin" ? " · Admin" : "" }}
              </p>
            </div>
            <button
              type="button"
              class="admin-close"
              aria-label="Close user management"
              :disabled="busy"
              @click="closeUser"
            >
              <AppIcon name="close" :size="20" />
            </button>
          </header>
          <InlineNotice
            v-if="status && activeDialog === 'user'"
            :tone="failed ? 'error' : 'neutral'"
            >{{ status }}</InlineNotice
          >
          <form @submit.prevent="saveModules">
            <fieldset
              class="admin-module-fieldset"
              :disabled="busy || selected.role === 'admin'"
            >
              <legend>Module access</legend>
              <label
                v-for="[key, label, description] in managedModules"
                :key="key"
                class="admin-option check"
              >
                <span
                  ><strong>{{ label }}</strong
                  ><small>{{ description }}</small></span
                ><input
                  v-model="draft[key]"
                  type="checkbox"
                  :aria-label="label"
                />
              </label>
            </fieldset>
            <p v-if="selected.role === 'admin'" class="admin-hint">
              Administrator access cannot be changed here.
            </p>
            <div v-else class="admin-dialog-footer">
              <button
                type="submit"
                class="dashboard-primary"
                :disabled="busy || !changed"
              >
                Save access
              </button>
            </div>
          </form>
          <div class="admin-security">
            <h3>Account security</h3>
            <div class="admin-security-row">
              <div>
                <strong>Active sessions</strong
                ><small
                  >{{ selected.sessionCount ?? 0 }} signed-in devices</small
                >
              </div>
              <button
                type="button"
                :disabled="busy || !selected.sessionCount"
                @click="revokeSessions(selected)"
              >
                Sign out everywhere ({{ selected.sessionCount ?? 0 }})
              </button>
            </div>
            <div v-if="selected.canDelete" class="admin-security-row">
              <div>
                <strong>Delete account</strong
                ><small>Permanently remove this account and its data.</small>
              </div>
              <button
                type="button"
                class="danger"
                :disabled="busy"
                @click="requestDeletion(selected)"
              >
                Delete account
              </button>
            </div>
          </div>
        </div>
      </dialog>
      <DeleteAccountDialog
        v-if="deleting"
        :email="deleting.email"
        :target-id="deleting.id"
        @close="deleting = undefined"
        @deleted="accountDeleted"
      />
    </div>
  </main>
</template>

<style scoped>
.admin-page .page-body {
  gap: 20px;
}
.admin-section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 18px var(--dashboard-panel-padding);
  border-bottom: 1px solid var(--line);
}
.admin-section-header h2,
.admin-section-header p,
.admin-dialog-heading h2,
.admin-dialog-heading p {
  margin: 0;
}
.admin-section-header p,
.admin-dialog-heading p {
  margin-top: 4px;
  font-size: 0.82rem;
  line-height: 1.4;
}
.admin-page .admin-new,
.admin-page .admin-manage {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
}
.admin-page .admin-new.dashboard-primary {
  background: var(--text);
  color: var(--bg);
  border-color: var(--text);
}
.admin-page .admin-new.dashboard-primary:not(:disabled):hover {
  opacity: 0.85;
}
.admin-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) 80px auto;
  align-items: center;
  gap: 16px;
}
.admin-table-heading {
  color: var(--muted);
  font-size: 0.75rem;
  padding: 9px var(--dashboard-panel-padding);
}
.admin-user {
  min-width: 0;
  border-top: 1px solid var(--line);
  padding: 14px var(--dashboard-panel-padding);
}
.admin-identity {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 11px;
}
.admin-avatar {
  flex: 0 0 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--panel-hover);
  color: var(--text);
  font-size: 0.82rem;
  font-weight: 550;
}
.admin-avatar {
  overflow: hidden;
}
.admin-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.admin-identity-text {
  min-width: 0;
  display: grid;
  gap: 4px;
  overflow-wrap: anywhere;
}
.admin-name {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.admin-name strong {
  font-weight: 550;
}
.admin-role {
  font-size: 0.68rem;
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 1px 5px;
  color: var(--muted);
}
.admin-identity-text small,
.admin-module-summary small,
.invite-row small {
  color: var(--muted);
  font-size: 0.8rem;
}
.admin-identity-text .admin-unverified {
  color: var(--danger);
}
.admin-module-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.admin-module-summary > span {
  background: var(--panel-hover);
  border-radius: 5px;
  padding: 4px 7px;
  font-size: 0.74rem;
}
.admin-session-count {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.admin-page .admin-manage {
  justify-self: end;
  border: 0;
  font-size: 0.85rem;
}
.admin-mobile-label {
  display: none;
}
.admin-empty {
  margin: 0;
  padding: 16px var(--dashboard-panel-padding);
  font-size: 0.85rem;
}
.admin-loading {
  padding: var(--dashboard-panel-padding);
}
.invite-row {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 14px var(--dashboard-panel-padding);
}
.invite-row + .invite-row {
  border-top: 1px solid var(--line);
}
.invite-row > div:first-child {
  display: grid;
  gap: 4px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.invite-row button {
  justify-self: end;
}
.admin-dialog {
  --dialog-width: 480px;
  --dialog-padding: 22px;
  box-sizing: border-box;
}
.admin-dialog-content {
  display: grid;
  gap: 18px;
  min-width: 0;
}
.admin-dialog-heading {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 10px;
}
.admin-dialog-heading > div {
  min-width: 0;
  overflow-wrap: anywhere;
}
.admin-page .admin-close {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 36px;
  min-height: 36px;
  padding: 0;
  border: 0;
}
.admin-page .admin-dialog form {
  max-width: none;
  min-width: 0;
  gap: 16px;
}
.admin-page .admin-module-fieldset {
  border: 0;
  padding: 0;
  min-width: 0;
}
.admin-module-fieldset legend {
  padding: 0;
  margin-bottom: 7px;
  font-size: 0.78rem;
}
.admin-page .admin-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0;
  padding: 11px 0;
  gap: 12px;
  border-bottom: 1px solid var(--line);
}
.admin-option > span,
.admin-security-row > div {
  min-width: 0;
  display: grid;
  gap: 3px;
}
.admin-option strong,
.admin-security-row strong {
  font-size: 0.88rem;
  font-weight: 550;
}
.admin-option small,
.admin-security-row small,
.admin-hint {
  color: var(--muted);
  font-size: 0.78rem;
  line-height: 1.4;
}
.admin-page .admin-option input {
  flex-shrink: 0;
}
.admin-invite-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.admin-invite-fields :is(input, select),
.admin-issued-invite input {
  min-width: 0;
  width: 100%;
}
.admin-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.admin-issued-invite {
  display: grid;
  gap: 14px;
}
.admin-security {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
.admin-security h3 {
  margin: 0 0 5px;
}
.admin-security-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
}
.admin-security-row button {
  flex-shrink: 0;
  font-size: 0.8rem;
}
.admin-hint {
  margin: 0;
}
@media (max-width: 760px) {
  .admin-table-heading {
    display: none;
  }
  .admin-user {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px 12px;
  }
  .admin-directory-list .admin-user:first-of-type {
    border-top: 0;
  }
  .admin-identity {
    grid-column: 1;
    grid-row: 1;
  }
  .admin-manage {
    grid-column: 2;
    grid-row: 1;
  }
  .admin-module-summary {
    grid-column: 1;
  }
  .admin-session-count {
    grid-column: 2;
    grid-row: 2;
    text-align: right;
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .admin-mobile-label {
    display: inline;
  }
  .invite-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px 12px;
  }
  .invite-row button {
    grid-column: 2;
    grid-row: 1 / span 2;
  }
}
@media (max-width: 400px) {
  .admin-dialog {
    --dialog-padding: 16px;
  }
  .admin-security-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 6px;
  }
  .admin-section-header {
    padding-block: 14px;
  }
}
</style>
