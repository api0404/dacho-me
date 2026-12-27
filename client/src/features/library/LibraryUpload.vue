<script setup lang="ts">
import {
  computed,
  markRaw,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  useTemplateRef,
} from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { pendingMutations } from "../../shared/api";
import type { CollectionRecord, FileRecord } from "../../shared/types";
import LibraryUploadResult from "./LibraryUploadResult.vue";
import { failure, send, useLibrary } from "./library-store";
import {
  canConvertVideo,
  fileKind,
  formatBytes,
  inlineImageTypes,
  inlineVideoTypes,
  isHeicFile,
  isVideoFile,
} from "./presentation";
import { ResumableUpload } from "./resumable-upload";
import { convertHeic } from "./upload-api";

interface Selected {
  key: number;
  file: File;
  muted: boolean;
  preview?: string;
}
const props = defineProps<{ owner: string; admin: boolean }>();
const { store, toast } = useLibrary();
const uploader = new ResumableUpload();
uploader.owner = props.owner;

const selected = ref<Selected[]>([]);
const status = ref("No files selected");
const options = reactive({
  visibility: "private",
  expiry: props.admin ? "2d" : "permanent",
  password: "",
  transcode: false,
  keepLocation: false,
});
const sharing = ref<"" | "individual" | "bundle">("");
const bundleName = ref("");
const optionsOpen = ref(false);
const uploading = ref(false);
const progress = ref<number>();
const result = ref<{ files: FileRecord[] } | { bundle: CollectionRecord }>();
const input = useTemplateRef("input");
const totalSize = computed(() =>
  selected.value.reduce((sum, { file }) => sum + file.size, 0),
);
const convertible = computed(() =>
  selected.value.some(({ file }) => canConvertVideo(file)),
);

let nextKey = 0;
function entry(file: File): Selected {
  const shown =
    inlineImageTypes.has(file.type) || inlineVideoTypes.has(file.type);
  return {
    key: nextKey++,
    file: markRaw(file),
    muted: false,
    preview: shown ? URL.createObjectURL(file) : undefined,
  };
}
function setSelected(next: Selected[]) {
  const kept = new Set(next.map((item) => item.key));
  for (const { key, preview } of selected.value)
    if (preview && !kept.has(key)) URL.revokeObjectURL(preview);
  if (next.length > 1 && selected.value.length <= 1) sharing.value = "";
  selected.value = next;
  if (!convertible.value) options.transcode = false;
  if (!next.length) {
    optionsOpen.value = false;
    options.keepLocation = false;
  }
  status.value = next.length
    ? `${next.length} selected · ${formatBytes(totalSize.value)}`
    : "No files selected";
}
async function choose(files: Iterable<File>, append = false) {
  try {
    const added: File[] = [];
    for (const file of [...files].filter((item) => item.size > 0)) {
      if (isHeicFile(file)) {
        status.value = `Converting ${file.name} to JPEG…`;
        added.push(await convertHeic(file));
      } else added.push(file);
    }
    setSelected([...(append ? selected.value : []), ...added.map(entry)]);
  } catch (error) {
    status.value = failure(error);
    toast(failure(error));
  }
}
const remove = (key: number) =>
  setSelected(selected.value.filter((item) => item.key !== key));

const dragging = ref(false);
function drop(event: DragEvent) {
  dragging.value = false;
  void choose(event.dataTransfer?.files ?? [], true);
}
function paste(event: ClipboardEvent) {
  if (location.pathname.replace(/\/$/, "") !== "/files") return;
  const files = [...(event.clipboardData?.files ?? [])];
  if (!files.length) return;
  void choose(files, true);
  location.hash = "upload";
}

async function uploadFiles(batch: Selected[], asBundle: boolean) {
  const size = batch.reduce((sum, { file }) => sum + file.size, 0);
  const started = performance.now();
  const uploaded: FileRecord[] = [];
  let before = 0;
  for (const { file, muted } of batch) {
    uploaded.push(
      await uploader.upload(
        file,
        {
          visibility: asBundle ? "private" : options.visibility,
          expiry: options.expiry,
          password: asBundle ? "" : options.password,
          transcode: options.transcode,
          keepLocation: options.keepLocation,
          muteAudio: muted,
        },
        (offset) => {
          const sent = before + offset;
          const speed =
            sent / Math.max(0.1, (performance.now() - started) / 1000);
          const left = speed ? Math.max(0, (size - sent) / speed) : 0;
          progress.value = (sent / size) * 100;
          status.value = `${file.name} · ${Math.round(progress.value)}% · ${formatBytes(speed)}/s · ${Math.ceil(left)}s left`;
        },
        (attempt) => {
          status.value = `Connection interrupted · retry ${attempt}/3`;
        },
      ),
    );
    before += file.size;
  }
  return uploaded;
}
async function upload() {
  const batch = [...selected.value];
  if (!batch.length || uploading.value) return;
  if (batch.length > 1 && !sharing.value)
    return toast("Choose separate URLs or one collection");
  const asBundle = batch.length > 1 && sharing.value === "bundle";
  if (asBundle && !bundleName.value.trim()) return toast("Name the collection");
  if (options.visibility === "protected" && options.password.length < 10)
    return toast("Viewer password needs 10 characters");
  pendingMutations.value++;
  uploader.reset();
  uploading.value = true;
  progress.value = 0;
  try {
    const files = await uploadFiles(batch, asBundle);
    progress.value = 100;
    result.value = asBundle
      ? await send<{ bundle: CollectionRecord }>("/bundles", "POST", {
          name: bundleName.value,
          visibility: options.visibility,
          expiry: options.expiry,
          password: options.password,
          fileIds: files.map((file) => file.id),
        })
      : { files };
    // Keep files that were added while the upload was running.
    setSelected(selected.value.filter((item) => !batch.includes(item)));
    if (input.value) input.value.value = "";
    if (!selected.value.length)
      status.value = `Uploaded ${batch.length} file${batch.length === 1 ? "" : "s"}`;
    await store.reload();
  } catch (error) {
    status.value =
      error instanceof Error && error.name === "AbortError"
        ? "Upload paused - select the same file to resume"
        : failure(error);
  } finally {
    pendingMutations.value--;
    uploading.value = false;
  }
}
onMounted(() => document.addEventListener("paste", paste));
onUnmounted(() => {
  document.removeEventListener("paste", paste);
  uploader.cancel();
  for (const { preview } of selected.value)
    if (preview) URL.revokeObjectURL(preview);
});
</script>

<template>
  <section
    id="upload"
    class="section dashboard-panel dashboard-inset dashboard-popovers"
  >
    <div class="section-head">
      <h2 tabindex="-1">Upload</h2>
      <p>HEIC and HEIF are converted to JPEG</p>
    </div>
    <label
      id="drop-zone"
      class="drop"
      :class="{ drag: dragging }"
      @dragenter.prevent="dragging = true"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="drop"
    >
      <input
        id="file"
        ref="input"
        type="file"
        multiple
        @change="choose(input?.files ?? [])"
      />
      <strong>Choose or drop files</strong>
      <span
        >Paste from clipboard or browse · Up to
        <span id="upload-limit">{{ admin ? "10 GB" : "2 GB" }}</span> per
        file</span
      >
    </label>
    <div v-if="selected.length" id="selection" class="selection">
      <div class="selection-head">
        <strong id="selection-count"
          >{{ selected.length }} file{{
            selected.length === 1 ? "" : "s"
          }}
          ready</strong
        ><span id="selection-total" class="status">{{
          formatBytes(totalSize)
        }}</span>
      </div>
      <div id="selection-grid" class="selection-grid">
        <article v-for="item in selected" :key="item.key" class="selected-card">
          <div class="selected-media">
            <span v-if="!item.preview" class="file-kind">{{
              fileKind(item.file)
            }}</span>
            <video
              v-else-if="inlineVideoTypes.has(item.file.type)"
              controls
              muted
              playsinline
              preload="metadata"
              :src="item.preview"
            ></video>
            <img v-else :src="item.preview" alt="" />
          </div>
          <span class="selected-name" :title="item.file.name">{{
            item.file.name
          }}</span><span class="selected-meta"
            >{{ item.file.type || "file" }} ·
            {{ formatBytes(item.file.size) }}</span
          ><label v-if="isVideoFile(item.file)" class="selected-audio"
            ><input
              v-model="item.muted"
              type="checkbox"
              :disabled="uploading"
            />
            Upload without sound</label
          ><button
            class="remove-file"
            :disabled="uploading"
            :aria-label="'Remove ' + item.file.name"
            @click="remove(item.key)"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </article>
      </div>
    </div>
    <div v-if="selected.length > 1" id="multi-choice" class="multi-choice">
      <div class="options">
        <label class="field"
          ><span>How should these be shared?</span
          ><select id="multi-mode" v-model="sharing">
            <option value="" disabled>Choose link format…</option>
            <option value="individual">A URL for each file</option>
            <option value="bundle">One collection URL</option>
          </select></label
        ><label v-if="sharing === 'bundle'" id="bundle-name-wrap" class="field"
          ><span>Collection name</span
          ><input
            id="bundle-name"
            v-model="bundleName"
            maxlength="100"
            placeholder="Weekend photos"
        /></label>
      </div>
    </div>
    <div class="options">
      <label class="field"
        ><span>Visibility</span
        ><select id="visibility" v-model="options.visibility">
          <option value="public">Public, unlisted</option>
          <option value="protected">Password protected</option>
          <option value="private">Only your account</option>
        </select></label
      >
      <label class="field"
        ><span>Expires</span
        ><select id="expiry" v-model="options.expiry">
          <option value="permanent">Never</option>
          <option value="1h">After 1 hour</option>
          <option value="1d">After 24 hours</option>
          <option value="2d">After 48 hours</option>
          <option value="7d">After 7 days</option>
          <option value="30d">After 30 days</option>
        </select></label
      >
      <label
        v-if="options.visibility === 'protected'"
        id="access-password-wrap"
        class="field"
        ><span>Viewer password</span
        ><input
          id="access-password"
          v-model="options.password"
          type="password"
          minlength="10"
          autocomplete="new-password"
      /></label>
    </div>
    <details
      v-show="selected.length"
      id="file-options"
      class="media-options"
      :open="optionsOpen"
      @toggle="optionsOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary>File options</summary>
      <label v-show="convertible" id="transcode-option" class="check"
        ><input id="transcode" v-model="options.transcode" type="checkbox" />
        Convert to MP4 for broader playback support</label
      >
      <label class="check"
        ><input
          id="keep-location"
          v-model="options.keepLocation"
          type="checkbox"
        />
        Keep location metadata</label
      >
      <p>GPS coordinates and place names are removed by default.</p>
    </details>
    <div class="actions">
      <button
        id="upload-button"
        class="dashboard-primary"
        :disabled="!selected.length || uploading"
        @click="upload"
      >
        Upload selected</button
      ><button v-if="uploading" id="cancel-button" @click="uploader.cancel()">
        Cancel</button
      ><span id="upload-status" class="status" aria-live="polite">{{
        status
      }}</span>
    </div>
    <div v-if="progress !== undefined" id="progress" class="progress">
      <span :style="{ width: progress + '%' }"></span>
    </div>
    <LibraryUploadResult v-if="result" :result="result" />
  </section>
</template>
