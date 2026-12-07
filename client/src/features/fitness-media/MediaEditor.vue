<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import InlineNotice from "../../shared/InlineNotice.vue";
import LibraryFilePicker from "../library/LibraryFilePicker.vue";
import { ResumableUpload } from "../library/resumable-upload";
import { convertHeic } from "../library/upload-api";
import { canConvertVideo, isHeicFile } from "../library/presentation";
import { formatDay, today } from "../nutrition/types";
import { number } from "../training/model";
import type { Session } from "../training/model";
import { emptyLinks, exerciseOptions, exerciseRef, perspectiveName, perspectives, sessionOptions, sessionRef,
  type Area, type Candidate, type Category, type Context, type Item, type Perspective } from "./model";

const props = defineProps<{ area: Area; category: Category; item?: Item; parent?: Item; context?: Context; sessions: Session[] }>();
const emit = defineEmits<{ saved: []; removed: [] }>();
const item = props.item;
const day = ref(item?.day || props.parent?.day || today());
const time = ref(item?.time ?? "");
const perspective = ref<Perspective | "">(item?.perspective ?? "");
const notes = ref(item?.notes ?? "");
const sharing = ref(item?.allowSharing ?? false);
const bodyId = ref(item?.bodyId ?? "");
const measurements = ref<{ id: string; day: string; values: { field: string; value: number }[] }[]>([]);
const loadingMeasurements = ref(false);
const unavailableMeasurements = ref(false);
const links = ref(item ? { exerciseId: item.exerciseId ?? "", sessionId: item.sessionId ?? "", setPageId: item.setPageId ?? "" } :
  props.context ? { ...props.context } : { ...emptyLinks });
const sessions = computed(() => sessionOptions(props.sessions));
const chosenSession = computed(() => props.sessions.find(session => sessionRef(session) === links.value.sessionId));
const exercises = computed(() => exerciseOptions(chosenSession.value ? [chosenSession.value] : props.sessions));
const sets = computed(() => (chosenSession.value?.exercises ?? [])
  .filter(exercise => !links.value.exerciseId || exerciseRef(exercise) === links.value.exerciseId ||
    exercise.sets.some(set => "page:" + set.pageId === links.value.exerciseId))
  .flatMap(exercise => exercise.sets.filter(set => set.pageId).map(set => ({
    id: set.pageId!, label: `${exercise.name} · Set ${number(set.order)} · ${number(set.reps)} reps`,
  }))));
const source = ref<File>();
const candidate = ref<Candidate>();
const picking = ref(false);
const error = ref("");
const status = ref("");
const busy = ref(false);
const confirmingRemoval = ref(false);
const upload = new ResumableUpload();
upload.owner = appUser.value?.id ?? "";
const base = "/fitness-media/" + props.area;
const accept = computed(() => props.category === "photo" ? "image/*" : props.category === "analysis" ?
  "image/*,application/pdf,.pdf" : "image/*,video/*");
let attempt: { payload: string; id: string } | undefined;
let disposed = false;

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    source.value = file;
    candidate.value = undefined;
    picking.value = false;
  }
  input.value = "";
}
function selectCandidate(file: Candidate) {
  candidate.value = file;
  source.value = undefined;
  picking.value = false;
}
async function loadMeasurements() {
  loadingMeasurements.value = true;
  try { measurements.value = (await apiJson<{ rows: typeof measurements.value }>("/weight/body/readings")).rows; }
  catch { unavailableMeasurements.value = true; }
  finally { loadingMeasurements.value = false; }
}
onMounted(() => { if (props.category === "photo") void loadMeasurements(); });
onUnmounted(() => { disposed = true; upload.cancel(); });

async function save() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    if (source.value) {
      let file = source.value;
      if (isHeicFile(file)) {
        status.value = "Converting photo…";
        file = await convertHeic(file);
      }
      if (disposed) return;
      upload.reset();
      status.value = "Uploading…";
      const result = await upload.upload(file, {
        fitnessCategory: props.category, visibility: "private", expiry: "permanent", password: "", keepLocation: false,
        transcode: canConvertVideo(file), muteAudio: false,
      }, bytes => {
        status.value = bytes >= file.size ? "Processing media…" : `Uploading… ${Math.floor(bytes / file.size * 100)}%`;
      }, () => { status.value = "Connection interrupted. Retrying…"; });
      candidate.value = { ...result, shared: 0 };
      source.value = undefined;
    }
    const metadata = {
      day: day.value, time: time.value || null, perspective: perspective.value || null, notes: notes.value,
      ...(props.category === "photo" ? { bodyId: bodyId.value || null, allowSharing: sharing.value } : {}),
      ...(props.category === "recording" ? {
        exerciseId: links.value.exerciseId || null, sessionId: links.value.sessionId || null, setPageId: links.value.setPageId || null,
      } : {}),
    };
    status.value = "Saving…";
    if (item) await apiJson(`${base}/items/${item.id}`, { method: "PATCH", body: JSON.stringify(metadata) });
    else {
      if (!candidate.value) throw new Error("Choose a file first.");
      const input = { ...metadata, category: props.category, fileId: candidate.value.id, parentId: props.parent?.id };
      const payload = JSON.stringify(input);
      if (attempt?.payload !== payload) attempt = { payload, id: crypto.randomUUID() };
      await apiJson(base, { method: "POST", body: JSON.stringify({ ...input, requestId: attempt.id }) });
    }
    emit("saved");
  } catch (cause) {
    if (!disposed) error.value = cause instanceof Error ? cause.message : "Could not save this attachment.";
  } finally { busy.value = false; status.value = ""; }
}
async function remove() {
  if (!item || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await apiJson(`${base}/items/${item.id}`, { method: "DELETE" });
    emit("removed");
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "Could not remove this attachment."; }
  finally { busy.value = false; }
}
</script>

<template>
  <form class="fitness-editor" @submit.prevent="save">
    <fieldset :disabled="busy">
      <div v-if="!item" class="fitness-fields">
        <div class="fitness-sources">
          <label class="fitness-file-button"><span>Files</span><input type="file" aria-label="Choose file" :accept="accept" @change="selectFile" /></label>
          <label v-if="category !== 'analysis'" class="fitness-file-button"><span>Camera</span><input type="file" :accept="category === 'photo' ? 'image/*' : 'video/*'" capture="environment" @change="selectFile" /></label>
          <button type="button" @click="picking = !picking" :aria-expanded="picking">Library</button>
        </div>
        <p v-if="source || candidate" class="fitness-filename">{{ source?.name || candidate?.name }}</p>
        <LibraryFilePicker v-if="picking" :endpoint="`${base}/library?category=${category}&sharing=${sharing}`" @select="selectCandidate" />
      </div>
      <div class="fitness-field-row">
        <label>Date<input v-model="day" type="date" required /></label>
        <label><span>Time <span class="muted">(optional)</span></span><input v-model="time" type="time" /></label>
      </div>
      <label v-if="category !== 'analysis'">Perspective
        <select v-model="perspective">
          <option value="">Unspecified</option>
          <option v-for="value in perspectives" :key="value" :value="value">{{ perspectiveName(value) }}</option>
        </select>
      </label>
      <template v-if="category === 'photo'">
        <label>Body measurement
          <select v-model="bodyId" :disabled="loadingMeasurements">
            <option value="">None</option>
            <option v-if="bodyId && !measurements.some(x => x.id === bodyId)" :value="bodyId">Linked measurement unavailable</option>
            <option v-for="entry in measurements" :key="entry.id" :value="entry.id">
              {{ formatDay(entry.day) }} · {{ entry.values.map(value => value.field).join(', ') }}
            </option>
          </select>
        </label>
        <small v-if="unavailableMeasurements" class="muted">Body measurements are unavailable.</small>
        <label class="fitness-checkbox fitness-sharing"><input v-model="sharing" type="checkbox" /> <span>Allow sharing through Library</span></label>
        <small v-if="sharing" class="muted">A Library link can share the image. When choosing an already shared file, anyone with its existing access keeps it.</small>
      </template>
      <template v-if="category === 'recording'">
        <label>Workout session
          <select v-model="links.sessionId" @change="links.exerciseId = ''; links.setPageId = ''">
            <option value="">None</option>
            <option v-if="links.sessionId && !sessions.some(x => x.id === links.sessionId)" :value="links.sessionId">Linked session unavailable</option>
            <option v-for="option in sessions" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <label>Exercise
          <select v-model="links.exerciseId" @change="links.setPageId = ''">
            <option value="">None</option>
            <option v-if="links.exerciseId && !exercises.some(x => x.id === links.exerciseId)" :value="links.exerciseId">Linked exercise</option>
            <option v-for="option in exercises" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <label v-if="links.sessionId || links.setPageId">Set
          <select v-model="links.setPageId" aria-label="Set">
            <option value="">None</option>
            <option v-if="links.setPageId && !sets.some(x => x.id === links.setPageId)" :value="links.setPageId">Linked set unavailable</option>
            <option v-for="option in sets" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
        </label>
        <p v-if="!sessions.length" class="muted">You can link this recording after your workout imports.</p>
      </template>
      <label>{{ category === 'recording' ? 'Technique notes' : 'Notes' }}<textarea v-model="notes" rows="2" maxlength="1800" /></label>
      <div class="fitness-actions fitness-editor-actions">
        <button class="primary" :disabled="!item && !source && !candidate">Save</button>
        <button v-if="item && !confirmingRemoval" type="button" @click="confirmingRemoval = true">Remove attachment</button>
      </div>
      <InlineNotice v-if="confirmingRemoval">
        Remove this association{{ item?.attachmentCount ? ' and its analysis associations' : '' }}? The files will stay in Library.
        <div class="fitness-actions"><button type="button" @click="remove">Remove</button><button type="button" @click="confirmingRemoval = false">Keep</button></div>
      </InlineNotice>
    </fieldset>
    <p v-if="status" role="status">{{ status }}</p>
    <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  </form>
</template>
