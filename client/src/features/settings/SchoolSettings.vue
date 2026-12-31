<script setup lang="ts">
import { accountTimezone } from "../../shared/calendar";
import { copyText } from "../../shared/clipboard";
import { formatDateTime, formatDateOf, displayDay } from "../../shared/format";
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import ConnectionStatus from "./ConnectionStatus.vue";
type SourceId = "webuntis" | "moodle";
type Source = {
  source: SourceId;
  lastSuccess: string;
  lastError: string | null;
  paused: boolean;
};
type Name = { code: string; fullName: string; alias: string };
type NameKind = "subject" | "teacher";
type Status = {
  sources: Source[];
  feedUrl: string | null;
  examsUrl: string | null;
  separateExams: boolean;
  names: Record<NameKind, Name[]>;
  timetable: { lessons: number; until: string } | null;
  total: number;
  upcoming: {
    key: string;
    title: string;
    startsAt: string;
    day: string | null;
    location: string;
  }[];
};
const providers: { id: SourceId; title: string; about: string }[] = [
  {
    id: "webuntis",
    title: "WebUntis",
    about:
      "Your full timetable with cancellations and changes, exams and homework.",
  },
  {
    id: "moodle",
    title: "Moodle",
    about: "Deadlines and events from your Moodle calendar.",
  },
];
const status = ref<Status>(),
  error = ref(""),
  notice = ref(""),
  busy = ref(false),
  connecting = ref<SourceId>();
const empty = () => ({ link: "", server: "", school: "", user: "", key: "" });
const form = ref(empty());
const manual = ref(false);
const nameGroups: { kind: NameKind; title: string }[] = [
  { kind: "subject", title: "Subjects" },
  { kind: "teacher", title: "Teachers" },
];
const names = ref<Record<NameKind, Record<string, string>>>({
  subject: {},
  teacher: {},
});
const separateExams = ref(false);
function fillPreferences(value: Status) {
  separateExams.value = value.separateExams;
  for (const { kind } of nameGroups)
    names.value[kind] = Object.fromEntries(
      value.names[kind].map(({ code, alias }) => [code, alias]),
    );
}
const base = "/school";
const rows = computed(() =>
  providers.map((provider) => ({
    ...provider,
    state: status.value?.sources.find((s) => s.source === provider.id),
  })),
);
const connectingTitle = computed(
  () => providers.find((p) => p.id === connecting.value)?.title ?? "",
);
async function act(action: () => Promise<Status>, done = "") {
  if (busy.value) return;
  busy.value = true;
  error.value = notice.value = "";
  try {
    status.value = await action();
    notice.value = done;
  } catch (e) {
    error.value = errorMessage(e, "School request failed.");
  } finally {
    busy.value = false;
  }
}
async function load() {
  await act(() => apiJson<Status>(base, { cache: "no-store" }));
  if (status.value) fillPreferences(status.value);
}
onMounted(load);
function closeForm() {
  connecting.value = undefined;
  form.value = empty();
  manual.value = false;
  error.value = "";
}
onUnmounted(closeForm);
async function connect() {
  const source = connecting.value!;
  const { link, ...fields } = form.value;
  await act(
    () =>
      apiJson<Status>(base + "/sources/" + source, {
        method: "PUT",
        body: JSON.stringify(manual.value ? fields : { link }),
      }),
    connectingTitle.value + " connected.",
  );
  if (error.value) return;
  fillPreferences(status.value!);
  closeForm();
}
const sync = (source: SourceId) =>
  act(() =>
    apiJson<Status>(base + "/sources/" + source + "/sync", {
      method: "POST",
      body: "{}",
    }),
  );
async function disconnect(source: SourceId, title: string) {
  if (
    !confirm(
      "Disconnect " + title + "? Its items also leave the calendar feed.",
    )
  )
    return;
  await act(() =>
    apiJson<Status>(base + "/sources/" + source, { method: "DELETE" }),
  );
}
async function savePreferences() {
  await act(
    () =>
      apiJson<Status>(base + "/preferences", {
        method: "PUT",
        body: JSON.stringify({
          aliases: names.value,
          separateExams: separateExams.value,
        }),
      }),
    "Saved. Google Calendar shows it after its next refresh.",
  );
  if (!error.value) fillPreferences(status.value!);
}
async function copyFeed(url: string) {
  error.value = notice.value = "";
  if (await copyText(url)) notice.value = "Calendar link copied.";
  else error.value = "Could not copy. Select the link and copy it manually.";
}
async function replaceFeed() {
  if (
    !confirm(
      "Replace the calendar link? Calendars using the current link stop updating.",
    )
  )
    return;
  await act(
    () => apiJson<Status>(base + "/calendar", { method: "POST", body: "{}" }),
    "New calendar link created.",
  );
}
const when = (item: Status["upcoming"][number]) =>
  item.day
    ? displayDay(item.day, {
        weekday: "short",
        day: "numeric",
        month: "short",
      })
    : new Date(item.startsAt).toLocaleString([], {
        timeZone: accountTimezone.value,
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
</script>
<template>
  <div class="dashboard-stack">
    <InlineNotice v-if="error && !connecting" tone="error">{{
      error
    }}</InlineNotice>
    <p v-if="notice" role="status">{{ notice }}</p>
    <section
      v-for="row in rows"
      :key="row.id"
      class="dashboard-panel dashboard-inset"
    >
      <SectionHeading :title="row.title"
        ><button
          v-if="row.state && !row.state.paused"
          type="button"
          :disabled="busy"
          @click="sync(row.id)"
        >
          Sync now
        </button></SectionHeading
      >
      <ConnectionStatus
        :label="
          !status
            ? 'Checking…'
            : !row.state
              ? 'Not connected'
              : row.state.paused
                ? 'Reconnect needed'
                : row.state.lastError
                  ? 'Connected with a problem'
                  : 'Connected'
        "
        :failed="!!row.state?.lastError"
      />
      <p class="muted">{{ row.about }}</p>
      <p v-if="row.state?.lastError" role="status">{{ row.state.lastError }}</p>
      <p v-if="row.state" class="muted">
        Last successful sync ·
        {{ formatDateTime(row.state.lastSuccess) }}
      </p>
      <div class="page-toolbar-controls">
        <button
          type="button"
          :disabled="busy || !status"
          @click="
            error = '';
            connecting = row.id;
          "
        >
          {{ row.state ? "Reconnect" : "Connect " + row.title }}
        </button>
        <button
          v-if="row.state"
          type="button"
          :disabled="busy"
          @click="disconnect(row.id, row.title)"
        >
          Disconnect
        </button>
      </div>
    </section>
    <section v-if="status?.feedUrl" class="dashboard-panel dashboard-inset">
      <SectionHeading title="Calendar feed" />
      <p class="muted">
        In Google Calendar on a computer, choose Other calendars → From URL and
        paste this link. Google decides how often it refreshes, which can take a
        day. Check WebUntis itself for same-day changes.
      </p>
      <label class="school-feed"
        >Private link<input
          :value="status.feedUrl"
          readonly
          @focus="($event.target as HTMLInputElement).select()"
      /></label>
      <label v-if="status.examsUrl" class="school-feed"
        >Exams link<input
          :value="status.examsUrl"
          readonly
          @focus="($event.target as HTMLInputElement).select()"
      /></label>
      <p v-if="status.examsUrl" class="muted">
        Add the exams link the same way, then pick its color in Google Calendar.
      </p>
      <p class="muted">
        Anyone with {{ status.examsUrl ? "these links" : "this link" }} can read
        your school items.
      </p>
      <div class="page-toolbar-controls">
        <button type="button" @click="copyFeed(status.feedUrl)">
          Copy link
        </button>
        <button
          v-if="status.examsUrl"
          type="button"
          @click="copyFeed(status.examsUrl)"
        >
          Copy exams link
        </button>
        <button type="button" :disabled="busy" @click="replaceFeed">
          Replace {{ status.examsUrl ? "links" : "link" }}
        </button>
      </div>
    </section>
    <form
      v-if="status?.feedUrl"
      class="dashboard-panel dashboard-inset dashboard-stack school-preferences"
      @submit.prevent="savePreferences"
    >
      <SectionHeading title="Names and exam color" />
      <label class="school-check"
        ><input v-model="separateExams" type="checkbox" /><span
          >Put exams in their own calendar
          <span class="muted"
            >Google uses one color per calendar. Exams leave the main calendar
            and get a second link you can color differently.</span
          ></span
        ></label
      >
      <template v-for="group in nameGroups" :key="group.kind">
        <details v-if="status.names[group.kind].length">
          <summary>
            {{ group.title }} ({{ status.names[group.kind].length }})
          </summary>
          <div class="school-names">
            <label v-for="name in status.names[group.kind]" :key="name.code"
              >{{ name.code
              }}<input
                v-model="names[group.kind][name.code]"
                autocomplete="off"
                maxlength="100"
                :placeholder="name.fullName || 'Name to show'"
            /></label>
          </div>
        </details>
      </template>
      <p class="muted">Leave a name empty to keep the WebUntis code.</p>
      <div class="page-toolbar-controls">
        <button class="dashboard-primary" :disabled="busy">Save</button>
      </div>
    </form>
    <section
      v-if="status?.sources.length"
      class="dashboard-panel dashboard-inset"
    >
      <SectionHeading title="Coming up" />
      <p v-if="status.timetable" class="muted">
        Timetable: {{ status.timetable.lessons }} lesson blocks until
        {{ formatDateOf(status.timetable.until) }}. Regular lessons are only in
        the calendar feed.
      </p>
      <p v-if="!status.total" class="muted">
        No exams, deadlines or changes coming up.
      </p>
      <ul v-else class="school-items">
        <li v-for="item in status.upcoming" :key="item.key">
          <strong>{{ item.title }}</strong>
          <span class="muted"
            >{{ when(item)
            }}{{ item.location ? " · " + item.location : "" }}</span
          >
        </li>
      </ul>
      <p v-if="status.total > status.upcoming.length" class="muted">
        Next {{ status.upcoming.length }} of {{ status.total }}. The calendar
        feed has all of them.
      </p>
    </section>
    <AppSheet
      :open="!!connecting"
      :title="'Connect ' + connectingTitle"
      @close="closeForm"
    >
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <form class="activity-editor" @submit.prevent="connect">
        <template v-if="connecting === 'webuntis'">
          <p class="muted">
            In WebUntis, open your name → Data access and show the QR code. Scan
            it with a QR reader and paste the untis:// link, or enter the
            details shown beside it.
          </p>
          <label v-if="!manual"
            >QR code link<input
              v-model="form.link"
              type="password"
              autocomplete="off"
              required
              maxlength="1000"
              placeholder="untis://setschool?…"
          /></label>
          <template v-else>
            <label
              >Server<input
                v-model="form.server"
                autocomplete="off"
                required
                maxlength="200"
                placeholder="name.webuntis.com"
            /></label>
            <label
              >School<input
                v-model="form.school"
                autocomplete="off"
                required
                maxlength="200"
            /></label>
            <label
              >User<input
                v-model="form.user"
                autocomplete="off"
                required
                maxlength="200"
            /></label>
            <label
              >Key<input
                v-model="form.key"
                type="password"
                autocomplete="off"
                required
                maxlength="200"
            /></label>
          </template>
          <button type="button" @click="manual = !manual">
            {{ manual ? "Paste the link instead" : "Enter details instead" }}
          </button>
        </template>
        <template v-else>
          <p class="muted">
            In Moodle, open Calendar → Import or export calendars → Export.
            Choose all events, then Get calendar URL.
          </p>
          <label
            >Calendar link<input
              v-model="form.link"
              type="password"
              autocomplete="off"
              required
              maxlength="1000"
              placeholder="https://…/calendar/export_execute.php?…"
          /></label>
        </template>
        <button class="dashboard-primary" :disabled="busy">
          {{ busy ? "Checking…" : "Connect" }}
        </button>
      </form>
    </AppSheet>
  </div>
</template>
<style src="../physical-activity/activity-editor.css"></style>
<style scoped>
.school-feed {
  display: grid;
  gap: 6px;
}
.school-feed input {
  width: 100%;
  min-width: 0;
}
.school-feed + .school-feed {
  margin-top: 12px;
}
.school-preferences {
  width: 100%;
  max-width: none;
}
.school-check {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.school-check > span,
.school-check .muted {
  display: block;
}
.school-names {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: 12px;
  margin-top: 12px;
}
.school-names label {
  display: grid;
  gap: 4px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.school-names input {
  width: 100%;
  min-width: 0;
}
.school-items {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.school-items li {
  display: grid;
  gap: 2px;
  overflow-wrap: anywhere;
}
</style>
