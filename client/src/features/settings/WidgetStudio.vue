<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import SectionHeading from "../../shared/SectionHeading.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import WidgetCodeEditor from "./WidgetCodeEditor.vue";

type Version = {
  id: string;
  label: string;
  digest: string;
  createdAt: string;
  gateway: boolean;
};
type Configuration = { refreshMinutes: number; bindings: unknown[] };
type DataSource = {
  name: string;
  scopes: string[];
  description: string;
  inputSchema: unknown;
};
type LibraryItem = {
  widget: string;
  name: string;
  builtIn: boolean;
  revision: string | null;
  draftId: string | null;
  developmentId: string | null;
};
type State = {
  configuration: Configuration;
  widget: string;
  name: string;
  builtIn: boolean;
  revision: string | null;
  draft: (Version & { source: string }) | null;
  developmentId: string | null;
  history: Version[];
  bundled: string;
  stableDigest: string | null;
};
const emit = defineEmits<{ devices: [] }>();
const view = ref<"code" | "data" | "history" | "style">("code");
const library = ref<LibraryItem[]>([]),
  state = ref<State>();
const source = ref(""),
  title = ref(""),
  loadedSource = ref(""),
  loadedTitle = ref("");
const loadedVersion = ref<string | null>(null),
  busy = ref(false),
  error = ref(""),
  notice = ref("");
const stylesheet = ref<{
  source: string;
  digest: string;
  marker: string;
  revision: string | null;
}>();
const styleEdit = ref("");
const displayName = ref(""),
  refreshMinutes = ref(30),
  bindingText = ref("[]"),
  dataSources = ref<DataSource[]>([]),
  dataPreview = ref(""),
  inspectedSource = ref("");
const sourceInfo = computed(() =>
  dataSources.value.find((s) => s.name === inspectedSource.value),
);
function configuration(): Configuration {
  const bindings = JSON.parse(bindingText.value);
  if (!Array.isArray(bindings)) throw Error("Bindings must be an array.");
  return { refreshMinutes: refreshMinutes.value, bindings };
}
const creating = ref(false),
  newName = ref(""),
  newSlug = ref(""),
  search = ref("");
const widgetId = computed(() => newSlug.value);
const canCreate = computed(
  () =>
    !!newName.value.trim() &&
    widgetId.value.length <= 64 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(widgetId.value),
);
const filtered = computed(() =>
  library.value.filter((w) =>
    (w.name + " " + w.widget)
      .toLowerCase()
      .includes(search.value.trim().toLowerCase()),
  ),
);
const dirty = computed(
  () =>
    source.value !== loadedSource.value || title.value !== loadedTitle.value,
);
const configurationDirty = computed(
  () =>
    !!state.value &&
    (displayName.value !== state.value.name ||
      refreshMinutes.value !== state.value.configuration.refreshMinutes ||
      bindingText.value !==
        JSON.stringify(state.value.configuration.bindings, null, 2)),
);
const validLength = computed(
  () =>
    source.value.length > 0 &&
    source.value.length <= 16000 &&
    source.value.startsWith("// @dacho-widget-ui\n"),
);
const published = computed(() =>
  state.value?.history.find((v) => v.id === state.value?.developmentId),
);
const selectVersion = ref("");
const selected = computed(() =>
  state.value?.history.find((v) => v.id === selectVersion.value),
);
const endpoint = "/widgets/studio";
function report(e: unknown) {
  error.value = e instanceof Error ? e.message : "Request failed.";
}
async function task(operation: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await operation();
  } catch (e) {
    report(e);
  } finally {
    busy.value = false;
  }
}
function apply(next: State) {
  state.value = next;
  displayName.value = next.name;
  refreshMinutes.value = next.configuration.refreshMinutes;
  bindingText.value = JSON.stringify(next.configuration.bindings, null, 2);
  dataPreview.value = "";
  source.value = loadedSource.value = next.draft?.source ?? next.bundled;
  loadedVersion.value = next.draft?.id ?? null;
  selectVersion.value = loadedVersion.value ?? "";
  title.value = loadedTitle.value = next.draft?.label ?? "Initial draft";
}
async function refreshLibrary() {
  library.value = (
    await apiJson<{ widgets: LibraryItem[] }>(endpoint + "/library", {
      cache: "no-store",
    })
  ).widgets;
}
async function refresh(widget = state.value?.widget) {
  await refreshLibrary();
  const id =
    widget && library.value.some((item) => item.widget === widget)
      ? widget
      : library.value[0]?.widget;
  if (!id) {
    state.value = undefined;
    source.value = loadedSource.value = "";
    title.value = loadedTitle.value = "";
    return;
  }
  apply(
    await apiJson<State>(endpoint + "?widget=" + encodeURIComponent(id), {
      cache: "no-store",
    }),
  );
}
function mayDiscard() {
  return (
    (!dirty.value && !configurationDirty.value) ||
    confirm("Discard unsaved widget changes?")
  );
}
function loadStylesheet() {
  void task(async () => {
    stylesheet.value = await apiJson<{
      source: string;
      digest: string;
      marker: string;
      revision: string | null;
    }>(endpoint + "/stylesheet", { cache: "no-store" });
    styleEdit.value = stylesheet.value.source;
  });
}
async function copyStylesheetMarker() {
  try {
    await navigator.clipboard.writeText(
      stylesheet.value?.marker ?? "// @dacho-widget-ui",
    );
    notice.value = "Stylesheet marker copied.";
  } catch {
    notice.value = "Copy the marker manually.";
  }
}
function saveStyle(reset = false) {
  if (
    !stylesheet.value ||
    !confirm(
      "Publish the shared stylesheet to all opted-in widgets? This is executable device code.",
    )
  )
    return;
  void task(async () => {
    stylesheet.value = await apiJson<{
      source: string;
      digest: string;
      marker: string;
      revision: string | null;
    }>(endpoint + "/stylesheet", {
      method: "PUT",
      body: JSON.stringify({
        source: reset ? null : styleEdit.value,
        expectedRevision: stylesheet.value!.revision,
        confirm: true,
      }),
    });
    styleEdit.value = stylesheet.value!.source;
    notice.value = "Shared stylesheet published.";
  });
}
function loadSources() {
  void task(async () => {
    dataSources.value = (
      await apiJson<{ sources: DataSource[] }>(endpoint + "/sources")
    ).sources;
  });
}
function testBindings() {
  void task(async () => {
    const result = await apiJson(endpoint + "/bindings/test", {
      method: "POST",
      body: JSON.stringify(configuration()),
    });
    dataPreview.value = JSON.stringify(result, null, 2);
  });
}
function configure() {
  if (
    !state.value ||
    (dirty.value && !confirm("Discard unsaved script changes?")) ||
    !confirm(
      "Apply widget configuration? Changed data bindings need device approval.",
    )
  )
    return;
  void task(async () => {
    await apiJson(endpoint + "/configuration", {
      method: "PUT",
      body: JSON.stringify({
        widget: state.value!.widget,
        name: displayName.value,
        configuration: configuration(),
        expectedRevision: state.value!.revision,
        confirm: true,
      }),
    });
    await refresh();
    notice.value = "Widget configuration saved.";
  });
}
function removeWidget() {
  if (
    !state.value ||
    !confirm("Delete this widget and revoke its device credentials?")
  )
    return;
  void task(async () => {
    await apiJson(endpoint + "/delete", {
      method: "POST",
      body: JSON.stringify({
        widget: state.value!.widget,
        expectedRevision: state.value!.revision,
        confirm: true,
      }),
    });
    await refresh();
    notice.value = "Widget deleted.";
  });
}
function reload() {
  if (mayDiscard()) void task(() => refresh());
}
function choose(widget: string) {
  if (widget !== state.value?.widget && mayDiscard()) {
    view.value = "code";
    void task(() => refresh(widget));
  }
}
function openNew() {
  if (!mayDiscard()) return;
  newName.value = "";
  newSlug.value = "";
  creating.value = true;
}
function setNewName(event: Event) {
  newName.value = (event.target as HTMLInputElement).value;
  newSlug.value = newName.value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}
function create() {
  if (!canCreate.value) return;
  void task(async () => {
    const result = await apiJson<State>(endpoint + "/library", {
      method: "POST",
      body: JSON.stringify({
        widget: widgetId.value,
        name: newName.value.trim(),
      }),
    });
    creating.value = false;
    search.value = "";
    view.value = "code";
    apply(result);
    await refreshLibrary();
    notice.value = "Widget created. Edit and save its first draft.";
  });
}
function validate() {
  if (!validLength.value) return;
  void task(async () => {
    const result = await apiJson<{ digest: string; bytes: number }>(
      endpoint + "/validate",
      { method: "POST", body: JSON.stringify({ source: source.value }) },
    );
    notice.value =
      "Valid JavaScript syntax · " +
      result.bytes.toLocaleString() +
      " bytes. Device behavior is not verified.";
  });
}
function save() {
  void task(async () => {
    if (
      !state.value ||
      !validLength.value ||
      !title.value.trim() ||
      configurationDirty.value
    )
      return;
    await apiJson(endpoint + "/draft", {
      method: "POST",
      body: JSON.stringify({
        widget: state.value.widget,
        source: source.value,
        label: title.value.trim(),
        expectedRevision: state.value.revision,
      }),
    });
    await refresh();
    notice.value = "Draft saved. No devices changed.";
  });
}
function loadVersion() {
  void task(async () => {
    if (!selected.value || !state.value || !mayDiscard()) return;
    const version = await apiJson<Version & { source: string }>(
      endpoint +
        "/versions/" +
        selected.value.id +
        "?widget=" +
        encodeURIComponent(state.value.widget),
      { cache: "no-store" },
    );
    source.value = loadedSource.value = version.source;
    title.value = loadedTitle.value = version.label;
    loadedVersion.value = version.gateway ? version.id : null;
  });
}
function restoreBundled() {
  if (!state.value || !mayDiscard()) return;
  source.value = loadedSource.value = state.value.bundled;
  loadedVersion.value = null;
  selectVersion.value = "";
  title.value = loadedTitle.value = state.value.builtIn
    ? "Bundled stable"
    : "Initial draft";
}
function publish(versionId: string | null) {
  if (!state.value || dirty.value || configurationDirty.value || busy.value)
    return;
  const message = versionId
    ? "Publish this exact saved version? It will execute as JavaScript on your opted-in development devices."
    : state.value.builtIn
      ? "Restore bundled stable for opted-in development devices?"
      : "Disable the published custom widget on opted-in devices?";
  if (!confirm(message)) return;
  void task(async () => {
    await apiJson(endpoint + "/publish", {
      method: "POST",
      body: JSON.stringify({
        widget: state.value!.widget,
        versionId,
        expectedRevision: state.value!.revision,
        confirm: true,
      }),
    });
    await refresh();
    notice.value = versionId
      ? "Development version published. Refresh the widget to test."
      : "Development publication reset.";
  });
}
function exportScript() {
  void task(async () => {
    const compiled = await apiJson<{ source: string }>(endpoint + "/compile", {
      method: "POST",
      body: JSON.stringify({ source: source.value }),
    });
    const url = URL.createObjectURL(
      new Blob([compiled.source], { type: "text/javascript" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = (state.value?.widget ?? "widget") + ".js";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
async function copySource() {
  try {
    await navigator.clipboard.writeText(source.value);
    notice.value = "Script copied.";
  } catch {
    notice.value = "Clipboard unavailable. Select the source manually.";
  }
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value || configurationDirty.value) {
    event.preventDefault();
    event.returnValue = "";
  }
}
onMounted(() => {
  window.addEventListener("beforeunload", beforeUnload);
  void task(() => refresh());
});
onBeforeUnmount(() => window.removeEventListener("beforeunload", beforeUnload));
</script>
<template>
  <section class="dashboard-panel dashboard-inset widget-studio">
    <PageToolbar title="Widget library">
      <button type="button" :disabled="busy" @click="reload">
        <AppIcon name="sync" :size="16" /> Reload
      </button>
      <button type="button" :disabled="busy" @click="openNew">
        <AppIcon name="add" :size="16" /> New
      </button>
    </PageToolbar>
    <p class="studio-description muted">
      Configure data, edit scripts and publish versions to paired devices.
    </p>

    <form
      v-if="creating"
      class="new-widget dashboard-stack"
      @submit.prevent="create"
    >
      <SectionHeading title="New widget" />
      <label
        >Name
        <input
          :value="newName"
          maxlength="80"
          required
          placeholder="Next workout"
          @input="setNewName"
      /></label>
      <label
        >Widget ID
        <span class="widget-id"
          ><input
            v-model="newSlug"
            required
            maxlength="64"
            aria-label="Widget ID"
            pattern="[a-z0-9]+(-[a-z0-9]+)*" /></span
      ></label>
      <small class="muted"
        >Use this ID as the Scriptable widget parameter. It cannot be changed
        later.</small
      >
      <div class="studio-actions">
        <button type="submit" :disabled="busy || !canCreate">
          Create widget</button
        ><button type="button" :disabled="busy" @click="creating = false">
          Cancel
        </button>
      </div>
    </form>
    <div v-if="library.length" class="studio-library">
      <input
        v-if="library.length > 4"
        v-model="search"
        placeholder="Search widgets"
        aria-label="Search widgets"
      />
      <div class="library-grid">
        <button
          v-for="item in filtered"
          :key="item.widget"
          type="button"
          class="library-item"
          :aria-pressed="item.widget === state?.widget"
          :disabled="busy"
          @click="choose(item.widget)"
        >
          <AppIcon
            :name="item.widget === 'nutrition' ? 'nutrition' : 'file'"
            :size="20"
          />
          <span class="library-name"
            ><strong>{{ item.name }}</strong
            ><small
              >{{ item.builtIn ? "Bundled" : "Custom" }} ·
              {{ item.widget }}</small
            ></span
          >
          <small class="library-status">{{
            item.developmentId
              ? "Published"
              : item.draftId
                ? "Draft"
                : item.builtIn
                  ? "Stable"
                  : "New"
          }}</small>
        </button>
      </div>
      <p v-if="!filtered.length" class="muted">No matching widgets.</p>
    </div>
    <div v-if="state" class="dashboard-stack studio-workspace">
      <SectionHeading :title="state.name">
        <span class="muted studio-status">{{
          dirty || configurationDirty
            ? "Unsaved changes"
            : state.developmentId
              ? "Development published"
              : state.builtIn
                ? "Bundled stable"
                : "Not published"
        }}</span>
      </SectionHeading>
      <div class="studio-context">
        <span>{{ state.widget }}</span
        ><span>{{
          state.developmentId
            ? published?.label || state.developmentId.slice(0, 8)
            : state.builtIn
              ? "Bundled stable"
              : "Not published"
        }}</span
        ><button type="button" @click="emit('devices')">Manage devices</button>
      </div>
      <nav class="studio-tabs" aria-label="Widget editor">
        <button
          type="button"
          :aria-pressed="view === 'code'"
          @click="view = 'code'"
        >
          Code
        </button>
        <button
          type="button"
          :aria-pressed="view === 'data'"
          @click="view = 'data'"
        >
          Data{{ configurationDirty ? " ·" : "" }}
        </button>
        <button
          type="button"
          :aria-pressed="view === 'history'"
          @click="view = 'history'"
        >
          Versions
        </button>
        <button
          type="button"
          :aria-pressed="view === 'style'"
          @click="view = 'style'"
        >
          Styles
        </button>
      </nav>
      <div v-show="view === 'data'" class="studio-pane">
        <div class="dashboard-stack">
          <div class="studio-field-grid">
            <label>Name <input v-model="displayName" maxlength="80" /></label
            ><label
              >Refresh interval (minutes)
              <input
                v-model.number="refreshMinutes"
                type="number"
                min="15"
                max="1440"
            /></label>
          </div>
          <p class="muted">
            Bindings use existing read-only MCP tools. Each item defines key,
            source, args and selected JSON paths. Paired devices must approve
            new or changed bindings.
          </p>
          <textarea
            v-model="bindingText"
            class="stylesheet-source"
            rows="10"
            aria-label="Data bindings JSON"
            spellcheck="false"
          />
          <div class="studio-actions">
            <button :disabled="busy" @click="loadSources">Browse sources</button
            ><button :disabled="busy" @click="testBindings">
              Test bindings</button
            ><button
              :disabled="busy"
              class="dashboard-primary"
              @click="configure"
            >
              Save configuration
            </button>
          </div>
          <div v-if="dataSources.length">
            <select v-model="inspectedSource" aria-label="Source schema">
              <option value="">Choose source</option>
              <option
                v-for="item in dataSources"
                :key="item.name"
                :value="item.name"
              >
                {{ item.name }}
              </option>
            </select>
            <p v-if="sourceInfo" class="muted">{{ sourceInfo.description }}</p>
            <pre v-if="sourceInfo" class="stylesheet-source">{{
              JSON.stringify(sourceInfo.inputSchema, null, 2)
            }}</pre>
          </div>
          <pre v-if="dataPreview" class="stylesheet-source">{{
            dataPreview
          }}</pre>
        </div>
      </div>
      <div v-show="view === 'code'" class="studio-pane">
        <p v-if="configurationDirty" class="muted">
          Save pending data configuration before saving or publishing code.
        </p>
        <label
          >Version label
          <input v-model="title" maxlength="120" :disabled="busy"
        /></label>
        <label class="studio-source-label" for="widget-source"
          ><strong>{{ state.widget }}.js</strong
          ><small
            >{{ source.length.toLocaleString() }} / 16,000 characters</small
          ></label
        >
        <WidgetCodeEditor v-model="source" :disabled="busy" @save="save" />
        <div class="studio-actions">
          <button
            type="button"
            :disabled="
              busy || configurationDirty || !validLength || !title.trim()
            "
            class="dashboard-primary"
            @click="save"
          >
            Save draft
          </button>
          <button
            type="button"
            :disabled="busy || !validLength"
            @click="validate"
          >
            Validate
          </button>
          <button type="button" :disabled="busy || !source" @click="copySource">
            <AppIcon name="copy" :size="16" /> Copy
          </button>
          <button
            type="button"
            :disabled="busy || !source"
            @click="exportScript"
          >
            <AppIcon name="data" :size="16" /> Export .js
          </button>
          <button
            type="button"
            :disabled="busy || dirty || configurationDirty || !loadedVersion"
            @click="publish(loadedVersion)"
          >
            Publish development
          </button>
        </div>
      </div>
      <div v-show="view === 'history'" class="studio-pane">
        <h3>Version history · {{ state.history.length }}</h3>
        <div class="dashboard-stack">
          <select v-model="selectVersion" aria-label="Saved version">
            <option value="">Select a saved version</option>
            <option
              v-for="version in state.history"
              :key="version.id"
              :value="version.id"
            >
              {{ version.label }} ·
              {{ new Date(version.createdAt).toLocaleString()
              }}{{
                !version.gateway
                  ? " · Archived"
                  : version.id === state.developmentId
                    ? " · Published"
                    : ""
              }}
            </option>
          </select>
          <div class="studio-actions">
            <button
              type="button"
              :disabled="busy || !selected"
              @click="
                loadVersion();
                view = 'code';
              "
            >
              Load version
            </button>
            <button
              type="button"
              :disabled="
                busy ||
                dirty ||
                !selected ||
                !selected.gateway ||
                selected.id !== loadedVersion
              "
              @click="publish(selected!.id)"
            >
              Publish selected / rollback
            </button>
            <button
              type="button"
              :disabled="busy"
              @click="
                restoreBundled();
                view = 'code';
              "
            >
              {{ state.builtIn ? "Load bundled" : "Load starter" }}
            </button>
            <button
              type="button"
              :disabled="busy || dirty || !state.developmentId"
              @click="publish(null)"
            >
              {{ state.builtIn ? "Reset development" : "Disable publication" }}
            </button>
          </div>
        </div>
      </div>
      <div v-show="view === 'style'" class="studio-pane">
        <h3>Shared widget stylesheet</h3>
        <p class="muted">
          Use WidgetUI for consistent typography, spacing, native progress bars,
          refresh controls and states. Start a script with the marker to compose
          the stylesheet when loading it. Script bodies stay immutable;
          Development loaders use the current account stylesheet.
        </p>
        <div class="studio-actions">
          <button type="button" :disabled="busy" @click="loadStylesheet">
            Load stylesheet</button
          ><button type="button" @click="copyStylesheetMarker">
            Copy marker
          </button>
        </div>
        <div v-if="stylesheet" class="dashboard-stack">
          <textarea
            v-model="styleEdit"
            class="stylesheet-source"
            rows="12"
            aria-label="Shared JavaScript stylesheet"
            spellcheck="false"
          />
          <div class="studio-actions">
            <button :disabled="busy" @click="saveStyle()">
              Publish stylesheet</button
            ><button :disabled="busy" @click="saveStyle(true)">
              Reset to default
            </button>
          </div>
        </div>
      </div>
      <InlineNotice v-if="notice">{{ notice }}</InlineNotice>
      <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
      <div v-if="!state.builtIn" class="studio-footer">
        <button
          type="button"
          class="danger"
          :disabled="busy"
          @click="removeWidget"
        >
          Delete widget
        </button>
      </div>
    </div>
    <InlineNotice v-else-if="error" tone="error">{{ error }}</InlineNotice>
    <p v-else-if="busy" class="muted">Loading widgets…</p>
  </section>
</template>
<style scoped>
.widget-studio {
  display: grid;
  min-width: 0;
  gap: 12px;
}
.studio-description {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.45;
}
.studio-library,
.new-widget,
.studio-workspace,
.studio-pane {
  min-width: 0;
}
.studio-library {
  display: grid;
  gap: 8px;
}
.library-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
  gap: 6px;
}
.library-item {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 8px;
  padding: 10px;
  min-height: 52px;
  min-width: 0;
  width: 100%;
  background: var(--panel);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.library-item[aria-pressed="true"] {
  background: var(--accent-surface);
  border-color: var(--accent);
}
.library-name {
  flex: 1;
  min-width: 0;
}
.library-name strong,
.library-name small {
  display: block;
  overflow-wrap: anywhere;
}
.library-name strong {
  font-size: 0.91rem;
}
.library-name small,
.library-status {
  color: var(--muted);
  font-size: 0.73rem;
}
.library-status {
  flex-shrink: 0;
}
.widget-studio .new-widget {
  border: 1px solid var(--line);
  padding: 12px;
  border-radius: var(--panel-radius);
  max-width: none;
  gap: 10px;
}
.widget-id {
  display: flex;
  align-items: center;
  gap: 4px;
}
.widget-id input {
  flex: 1;
  min-width: 0;
}
.studio-workspace {
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.studio-status {
  font-size: 0.78rem;
}
.studio-context {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
  font-size: 0.8rem;
  color: var(--muted);
}
.studio-context button {
  margin-left: auto;
  font-size: 0.8rem;
}
.studio-tabs {
  display: flex;
  gap: 3px;
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
}
.studio-tabs button {
  flex: 1;
  width: auto;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  color: var(--muted);
  padding: 7px 8px;
  white-space: nowrap;
}
.studio-tabs button[aria-pressed="true"] {
  border-bottom-color: var(--accent);
  color: var(--text);
  font-weight: 600;
}
.studio-pane {
  display: grid;
  gap: 10px;
}
.studio-pane h3 {
  margin: 0;
  font-size: 0.93rem;
  font-weight: 600;
}
.studio-field-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}
.studio-pane p {
  margin: 0;
  font-size: 0.84rem;
}
.studio-source-label,
.studio-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.studio-source-label {
  justify-content: space-between;
}
.studio-source-label small {
  color: var(--muted);
}
.studio-actions button,
.widget-studio :deep(.page-toolbar-controls button) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  width: auto;
}
.stylesheet-source {
  width: 100%;
  box-sizing: border-box;
  max-height: 20rem;
  overflow: auto;
  white-space: pre;
  font-size: 0.8rem;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.studio-footer {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.widget-studio input,
.widget-studio select {
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
@media (max-width: 480px) {
  .library-grid {
    grid-template-columns: 1fr;
  }
  .studio-field-grid {
    grid-template-columns: 1fr;
  }
  .studio-tabs button,
  .studio-actions button {
    font-size: 0.82rem;
  }
  .studio-context button {
    margin-left: 0;
  }
}
</style>
