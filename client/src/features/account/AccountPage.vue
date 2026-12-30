<script setup lang="ts">
import { appOrigin } from "../../shared/hosts";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import { computed, onMounted, ref, watch } from "vue";
import { accountTimezone, setCalendarTimezone } from "../../shared/calendar";
import { apiJson, requestJson } from "../../shared/api";
import type {
  AccountProfile,
  AuthSessionResponse,
  BrowserSession,
} from "../../shared/types";
import { browserSession } from "../../shared/browserSession";
import { signInUrl, signOutBrowser } from "../../shared/session";
import DeleteAccountDialog from "./DeleteAccountDialog.vue";
import AccountSecurity from "./AccountSecurity.vue";
import PersonalDetails from "./PersonalDetails.vue";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import "./account.css";

type PublicMode = "signin" | "signup" | "forgot" | "reset" | "verify";
const pathMode: Record<string, PublicMode> = {
  "/sign-up": "signup",
  "/forgot-password": "forgot",
  "/reset-password": "reset",
  "/verify-email": "verify",
};
const props = defineProps<{
  settingsPanel?: "account" | "data";
}>();
const pathname = props.settingsPanel ? "/account" : window.location.pathname;
const mode = computed(() => pathMode[pathname] || "signin");
const session = ref<AuthSessionResponse | null>(null);
const accountLoading = ref(pathname === "/account");
const sessions = ref<BrowserSession[]>([]);
const sessionsLoaded = ref(false);
const sessionsLoading = ref(false);
const profile = ref<AccountProfile | null>(null);
const profileForm = ref({ name: "" });
const accountPanel = computed(() => props.settingsPanel || "account");
const timezoneDraft = ref(accountTimezone.value),
  timezoneBusy = ref(false),
  timezoneNotice = ref("");
watch(accountTimezone, (value) => {
  timezoneDraft.value = value;
});
async function saveTimezone() {
  timezoneBusy.value = true;
  timezoneNotice.value = "";
  try {
    const saved = await apiJson<{ timezone: string }>("/account/calendar", {
      method: "PUT",
      body: JSON.stringify({ timezone: timezoneDraft.value.trim() }),
    });
    setCalendarTimezone(saved.timezone);
    timezoneNotice.value = "Time zone saved.";
  } catch (error) {
    timezoneNotice.value =
      error instanceof Error ? error.message : "Could not save time zone.";
  } finally {
    timezoneBusy.value = false;
  }
}

const avatarVersion = ref(0);
const deleting = ref(false);
const deleted = () => location.replace("/sign-in?deleted=1");
const avatarUrl = computed(() => {
  const image = profile.value?.image;
  return image
    ? `${image}${image.includes("?") ? "&" : "?"}v=${avatarVersion.value}`
    : "";
});
const query = new URLSearchParams(location.search);
const deniedModule = query.get("access");
const status = ref(
  query.get("deleted") === "1"
    ? "Your account was deleted."
    : query.get("reason") === "session"
      ? "Sign in again to continue."
      : deniedModule === "files"
        ? "Files is not enabled for this account."
        : deniedModule === "boostcamp"
          ? "Training is not enabled for this account."
          : deniedModule === "nutrition"
            ? "Nutrition is not enabled for this account."
            : deniedModule === "weight"
              ? "Weight is not enabled for this account."
              : deniedModule === "admin"
                ? "Administrator access is required."
                : "",
);
const busy = ref(false);
const signin = ref({ email: "", password: "" });
const signup = ref({
  name: "",
  email: "",
  password: "",
  invite: new URLSearchParams(location.search).get("invite") || "",
});
const forgotEmail = ref("");
const resetPassword = ref("");
const verificationKey = "dacho-verification-email";
const verificationEmail = ref("");
if (mode.value === "verify") {
  try {
    verificationEmail.value = sessionStorage.getItem(verificationKey) || "";
  } catch {}
}

const safeNext = () => {
  if (/^#pair:[A-Za-z0-9_-]{43}$/.test(location.hash))
    return "/more?view=digital-activity" + location.hash;
  const value = new URLSearchParams(location.search).get("next");
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\"))
    return "/account";
  const target = new URL(value, location.origin);
  return target.origin === location.origin
    ? `${target.pathname}${target.search}${target.hash}`
    : "/account";
};
const run = async (action: () => Promise<void>, done = "Done.") => {
  busy.value = true;
  status.value = "Working…";
  try {
    await action();
    status.value = done;
  } catch (error) {
    status.value = error instanceof Error ? error.message : "Request failed.";
  } finally {
    busy.value = false;
  }
};
async function loadAccount() {
  session.value = await browserSession();
  if (!session.value?.user) {
    if (pathname === "/account") location.replace(signInUrl(true));
    return;
  }
  if (location.pathname === "/sign-in") {
    location.href = safeNext();
    return;
  }
  if (pathname !== "/account") return;
  profile.value = await apiJson<AccountProfile>("/account/profile");
  profileForm.value = { name: profile.value.name };
}
const submitSignin = () =>
  run(async () => {
    await requestJson("/auth/sign-in/email", {
      method: "POST",
      body: JSON.stringify({ ...signin.value, rememberMe: true }),
    });
    location.href = safeNext();
  });
const submitSignup = () =>
  run(async () => {
    await requestJson("/auth/sign-up/email", {
      method: "POST",
      headers: { "x-invite-token": signup.value.invite },
      body: JSON.stringify({
        name: signup.value.name,
        email: signup.value.email,
        password: signup.value.password,
      }),
    });
    try {
      sessionStorage.setItem(verificationKey, signup.value.email);
    } catch {}
    location.replace("/verify-email");
  });
const resendVerification = () =>
  run(async () => {
    await requestJson("/auth/send-verification-email", {
      method: "POST",
      body: JSON.stringify({
        email: verificationEmail.value,
        callbackURL: appOrigin + "/sign-in",
      }),
    });
  }, "If that address is waiting for verification, we sent a new link.");
const submitForgot = () =>
  run(async () => {
    await requestJson("/auth/request-password-reset", {
      method: "POST",
      body: JSON.stringify({
        email: forgotEmail.value,
        redirectTo: appOrigin + "/reset-password",
      }),
    });
  }, "If the account exists, a reset link has been sent.");
const submitReset = () =>
  run(async () => {
    await requestJson("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({
        newPassword: resetPassword.value,
        token: new URLSearchParams(location.search).get("token"),
      }),
    });
  }, "Password reset. You can now sign in.");
async function loadSessions() {
  sessionsLoading.value = true;
  try {
    sessions.value = await requestJson<BrowserSession[]>(
      "/auth/list-sessions",
      { cache: "no-store" },
    );
    sessionsLoaded.value = true;
  } finally {
    sessionsLoading.value = false;
  }
}
const showSessions = () => run(loadSessions, "");
function signOutEverywhere() {
  if (
    !confirm(
      "Sign out on every device, including this one? You will need to sign in again.",
    )
  )
    return;
  return run(async () => {
    await requestJson("/auth/revoke-sessions", { method: "POST", body: "{}" });
    await signOutBrowser();
  }, "");
}
const revokeSession = (token: string) =>
  run(async () => {
    await requestJson("/auth/revoke-session", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    await loadSessions();
  }, "Session revoked.");
const saveProfile = () =>
  run(async () => {
    profile.value = await apiJson<AccountProfile>("/account/profile", {
      method: "PATCH",
      body: JSON.stringify(profileForm.value),
    });
    profileForm.value = { name: profile.value.name };
    if (session.value?.user) session.value.user.name = profile.value.name;
  }, "Profile saved.");
const uploadAvatar = (event: Event) =>
  run(async () => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 2 * 1024 * 1024
    )
      throw new Error("Choose a JPEG, PNG, or WebP image up to 2 MB.");
    const result = await apiJson<{ image: string }>("/account/avatar", {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (profile.value) profile.value.image = result.image;
    avatarVersion.value++;
    input.value = "";
  }, "Profile image updated.");
const removeAvatar = () =>
  run(async () => {
    await apiJson("/account/avatar", { method: "DELETE" });
    if (profile.value) profile.value.image = null;
  }, "Profile image removed.");
onMounted(async () => {
  try {
    await loadAccount();
  } catch (error) {
    status.value =
      error instanceof Error ? error.message : "Could not load account.";
  } finally {
    accountLoading.value = false;
  }
});
</script>

<template>
  <component
    :is="settingsPanel ? 'div' : 'main'"
    class="account-page"
    :class="[
      { 'dashboard-page': pathname === '/account' },
      settingsPanel ? 'settings-embedded' : 'page-grid site-frame',
    ]"
  >
    <PageHeader
      v-if="!settingsPanel"
      :title="
        pathname === '/account'
          ? 'Account'
          : {
              signin: 'Sign in',
              signup: 'Create account',
              forgot: 'Reset password',
              reset: 'Choose a new password',
              verify: 'Verify email',
            }[mode]
      "
    />
    <div class="page-body">
      <InlineNotice v-if="status" class="status">{{ status }}</InlineNotice>

      <LoadingSkeleton
        v-if="accountLoading"
        layout="form"
        label="Loading account…"
      />
      <template v-else-if="pathname === '/account' && session?.user && profile">
        <div
          v-if="accountPanel === 'account'"
          class="dashboard-stack account-preferences"
        >
          <section class="account-profile dashboard-panel dashboard-inset">
            <div class="profile-heading">
              <img
                v-if="avatarUrl"
                class="avatar"
                :src="avatarUrl"
                alt="Your profile image"
              />
              <div v-else class="avatar avatar-placeholder" aria-hidden="true">
                {{ profile.name.slice(0, 1).toUpperCase() }}
              </div>
              <div>
                <h2>{{ profile.name }}</h2>
                <p class="muted">{{ profile.email }}</p>
              </div>
            </div>
            <div class="profile-photo-controls">
              <div class="actions">
                <label class="file-button"
                  >Change photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    :disabled="busy"
                    @change="uploadAvatar"
                  />
                </label>
                <button
                  v-if="profile.image"
                  type="button"
                  :disabled="busy"
                  @click="removeAvatar"
                >
                  Remove photo
                </button>
              </div>
              <p class="muted">
                Used on your public pages · JPEG, PNG, or WebP · up to 2 MB
              </p>
            </div>
            <form class="account-full-field" @submit.prevent="saveProfile">
              <label
                >Account name<input
                  v-model.trim="profileForm.name"
                  maxlength="80"
                  autocomplete="name"
                  required
              /></label>
              <button
                class="dashboard-primary"
                :disabled="busy || profileForm.name === profile.name"
              >
                Save account name
              </button>
            </form>
          </section>
          <PersonalDetails />
          <section
            id="account-calendar"
            class="dashboard-panel dashboard-inset"
          >
            <h2>Time zone</h2>
            <p class="muted">
              Account calendar for tracking and reports. Stored source dates and
              past reminders are preserved.
            </p>
            <form class="tracker-form" @submit.prevent="saveTimezone">
              <label
                >IANA time zone<input
                  v-model.trim="timezoneDraft"
                  required
                  maxlength="80"
                  placeholder="Europe/Vienna"
              /></label>
              <button
                type="submit"
                :disabled="timezoneBusy || timezoneDraft === accountTimezone"
              >
                Save time zone
              </button>
            </form>
            <p v-if="timezoneNotice" role="status">{{ timezoneNotice }}</p>
          </section>
          <AccountSecurity
            :can-change-email="profile.canChangeEmail === true"
            :email="profile.email"
          />
          <section class="dashboard-panel dashboard-inset account-sessions">
            <h2>Active sessions</h2>
            <LoadingSkeleton
              v-if="sessionsLoading && !sessionsLoaded"
              :count="2"
              label="Loading active sessions…"
            />
            <div v-if="sessionsLoaded">
              <div v-for="item in sessions" :key="item.token" class="row">
                <span
                  >{{ item.userAgent || "Unknown client"
                  }}<small>{{
                    new Date(item.createdAt).toLocaleString()
                  }}</small></span
                >
                <button
                  type="button"
                  :disabled="busy"
                  @click="revokeSession(item.token)"
                >
                  Revoke
                </button>
              </div>
              <p v-if="!sessions.length">No active sessions.</p>
            </div>
            <div class="actions">
              <button
                v-if="!sessionsLoaded"
                type="button"
                :disabled="busy"
                @click="showSessions"
              >
                Show active sessions
              </button>
              <button
                class="danger"
                type="button"
                :disabled="busy"
                @click="signOutEverywhere"
              >
                Sign out everywhere
              </button>
            </div>
          </section>
        </div>

        <div v-if="accountPanel === 'data'" class="dashboard-stack">
          <section class="dashboard-panel dashboard-inset">
            <h2>Download account data</h2>
            <p class="muted">
              Export your profile, public pages, file metadata, collections,
              links and saved projects. Original files are available in Files
              and tracking records have separate JSON exports.
            </p>
            <JsonExportButton scope="account" label="Download account JSON" />
          </section>
          <section
            v-if="profile.canDelete"
            id="delete-account"
            class="dashboard-panel dashboard-inset"
          >
            <h2>Delete account</h2>
            <p class="muted">
              Permanently remove your dacho.me account and its data.
            </p>
            <div class="actions">
              <button type="button" class="danger" @click="deleting = true">
                Delete my account
              </button>
            </div>
          </section>
          <DeleteAccountDialog
            v-if="deleting"
            :email="profile.email"
            @close="deleting = false"
            @deleted="deleted"
          />
        </div>
      </template>
      <template v-else-if="pathname !== '/account'">
        <section class="page-section-flush" v-if="mode === 'signin'">
          <form @submit.prevent="submitSignin">
            <label
              >Email<input
                v-model="signin.email"
                type="email"
                autocomplete="email"
                required /></label
            ><label
              >Password<input
                v-model="signin.password"
                type="password"
                autocomplete="current-password"
                required /></label
            ><button :disabled="busy">Sign in</button>
          </form>
          <p>
            <a href="/forgot-password">Forgot password?</a> ·
            <a href="/verify-email">Resend verification</a> ·
            <a href="/sign-up">Create invited account</a>
          </p>
        </section>
        <section class="page-section-flush" v-else-if="mode === 'signup'">
          <form @submit.prevent="submitSignup">
            <label
              >Name<input
                v-model="signup.name"
                autocomplete="name"
                required /></label
            ><label
              >Email<input
                v-model="signup.email"
                type="email"
                autocomplete="email"
                required /></label
            ><label
              >Password (12+ characters)<input
                v-model="signup.password"
                type="password"
                minlength="12"
                autocomplete="new-password"
                required /></label
            ><label
              >Invite token<input v-model="signup.invite" required /></label
            ><button :disabled="busy">Create account</button>
          </form>
          <p>
            Invite expired or missing?
            <a href="/support?topic=invite">Request a replacement</a>.
          </p>
        </section>
        <section class="page-section-flush" v-else-if="mode === 'forgot'">
          <form @submit.prevent="submitForgot">
            <label
              >Email<input
                v-model="forgotEmail"
                type="email"
                autocomplete="email"
                required /></label
            ><button :disabled="busy">Send reset link</button>
          </form>
        </section>
        <section class="page-section-flush" v-else-if="mode === 'reset'">
          <form @submit.prevent="submitReset">
            <label
              >New password<input
                v-model="resetPassword"
                type="password"
                minlength="12"
                autocomplete="new-password"
                required /></label
            ><button :disabled="busy">Reset password</button>
          </form>
        </section>
        <section class="page-section-flush" v-else>
          <p>
            Open the verification link in your inbox to finish setting up your
            account.
          </p>
          <form @submit.prevent="resendVerification">
            <label
              >Email<input
                v-model.trim="verificationEmail"
                type="email"
                autocomplete="email"
                maxlength="254"
                required
            /></label>
            <button type="submit" :disabled="busy">
              Resend verification email
            </button>
          </form>
          <p>
            <a href="/sign-in">Back to sign in</a> ·
            <a href="/support?topic=account">Get help</a>
          </p>
        </section>
      </template>
    </div>
  </component>
</template>
