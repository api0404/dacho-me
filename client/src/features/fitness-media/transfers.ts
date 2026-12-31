import { errorMessage } from "../../shared/errorMessage.ts";
import { reactive, shallowRef } from "vue";
import { apiJson, pendingMutations } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { canConvertVideo, isHeicFile } from "../library/presentation";
import { ResumableUpload } from "../library/resumable-upload";
import { convertHeic } from "../library/upload-api";
import type { Area, Category, Perspective } from "./model";

export interface AttachmentDetails {
  day: string;
  time: string | null;
  perspective: Perspective | null;
  notes: string;
  bodyId?: string | null;
  allowSharing?: boolean;
  exerciseId?: string | null;
  sessionId?: string | null;
  setPageId?: string | null;
}
type Attachment = AttachmentDetails & { category: Category; parentId?: string };
type Phase =
  | "queued"
  | "converting"
  | "uploading"
  | "retrying"
  | "processing"
  | "saving"
  | "saved"
  | "failed";
export interface Transfer {
  id: string;
  name: string;
  phase: Phase;
  progress: number;
  error: string;
}
interface Job {
  owner: string;
  area: Area;
  input: Attachment;
  file: File;
  preparedFile?: File;
  fileId?: string;
  upload: ResumableUpload;
  controller: AbortController;
}
export const fitnessTransfers = shallowRef<readonly Transfer[]>([]);
const jobs = new Map<string, Job>();
let uploading = false;

export function startFitnessTransfer(
  area: Area,
  file: File,
  input: Attachment,
) {
  const owner = appUser.value?.id;
  if (!owner) throw new Error("Sign in to upload media.");
  const transfer = reactive<Transfer>({
    id: crypto.randomUUID(),
    name: file.name,
    phase: "queued",
    progress: 0,
    error: "",
  });
  const upload = new ResumableUpload();
  upload.owner = owner;
  jobs.set(transfer.id, {
    owner,
    area,
    input,
    file,
    upload,
    controller: new AbortController(),
  });
  fitnessTransfers.value = [...fitnessTransfers.value, transfer];
  void runNext();
}

export function dismissFitnessTransfer(transfer: Transfer) {
  if (transfer.phase !== "failed" && transfer.phase !== "saved") return;
  jobs.delete(transfer.id);
  fitnessTransfers.value = fitnessTransfers.value.filter(
    (entry) => entry.id !== transfer.id,
  );
}

export function retryFitnessTransfer(transfer: Transfer) {
  if (transfer.phase !== "failed" || !jobs.has(transfer.id)) return;
  transfer.phase = "queued";
  transfer.error = "";
  void runNext();
}

async function runNext() {
  if (uploading) return;
  const transfer = fitnessTransfers.value.find(
    (entry) => entry.phase === "queued",
  );
  const job = transfer && jobs.get(transfer.id);
  if (!transfer || !job) return;
  const current = () =>
    jobs.get(transfer.id) === job && appUser.value?.id === job.owner;
  uploading = true;
  pendingMutations.value++;
  try {
    if (!current()) return;
    if (!job.fileId) {
      if (!job.preparedFile) {
        if (isHeicFile(job.file)) {
          transfer.phase = "converting";
          job.preparedFile = await convertHeic(job.file, job.controller.signal);
        } else job.preparedFile = job.file;
      }
      if (!current()) return;
      const file = job.preparedFile;
      transfer.phase = "uploading";
      const result = await job.upload.upload(
        file,
        {
          fitnessCategory: job.input.category,
          visibility: "private",
          expiry: "permanent",
          password: "",
          keepLocation: false,
          transcode: canConvertVideo(file),
          muteAudio: false,
        },
        (bytes) => {
          transfer.progress = Math.floor((bytes / file.size) * 100);
          transfer.phase = bytes >= file.size ? "processing" : "uploading";
        },
        () => {
          transfer.phase = "retrying";
        },
      );
      job.fileId = result.id;
    }
    if (!current()) return;
    transfer.phase = "saving";
    await apiJson("/fitness-media/" + job.area, {
      method: "POST",
      signal: job.controller.signal,
      body: JSON.stringify({
        ...job.input,
        fileId: job.fileId,
        requestId: transfer.id,
      }),
    });
    if (!current()) return;
    jobs.delete(transfer.id);
    transfer.phase = "saved";
    window.setTimeout(() => dismissFitnessTransfer(transfer), 5000);
  } catch (cause) {
    if (!current()) return;
    transfer.phase = "failed";
    transfer.error = errorMessage(cause, "Could not save this attachment.");
  } finally {
    pendingMutations.value--;
    uploading = false;
    if (!current() && jobs.get(transfer.id) === job) {
      jobs.delete(transfer.id);
      fitnessTransfers.value = fitnessTransfers.value.filter(
        (entry) => entry.id !== transfer.id,
      );
    }
    void runNext();
  }
}

window.addEventListener("dacho:clear-records", () => {
  for (const job of jobs.values()) {
    job.controller.abort();
    job.upload.cancel();
  }
  jobs.clear();
  fitnessTransfers.value = [];
});
