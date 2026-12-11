import { ApiError, apiJson } from "../../shared/api";
import type { FileRecord } from "../../shared/types";
import { sendUploadChunk } from "./upload-api";

export interface UploadOptions {
  visibility: string;
  expiry: string;
  password: string;
  transcode: boolean;
  keepLocation: boolean;
  muteAudio: boolean;
  fitnessCategory?: "photo" | "recording" | "analysis";
}
type UploadProgress = {
  offset: number;
  complete?: false;
  processing?: boolean;
};
type UploadResult =
  UploadProgress | { offset: number; complete: true; file: FileRecord };
type UploadStatus = UploadResult & { uploadId: string; chunkSize?: number };
const canRetry = (error: unknown) =>
  error instanceof TypeError ||
  (error instanceof ApiError &&
    ([0, 408, 409, 429].includes(error.status) || error.status >= 502));
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class ResumableUpload {
  owner = "";
  private request?: XMLHttpRequest;
  private controller = new AbortController();
  reset() {
    this.controller = new AbortController();
  }
  cancel() {
    this.controller.abort();
    this.request?.abort();
  }

  async upload(
    file: File,
    options: UploadOptions,
    progress: (bytes: number) => void,
    retry: (attempt: number) => void,
  ): Promise<FileRecord> {
    const { signal } = this.controller;
    signal.throwIfAborted();
    const fingerprint = JSON.stringify([
      this.owner,
      file.name,
      file.size,
      file.lastModified,
      options.visibility,
      options.expiry,
      options.transcode,
      options.keepLocation,
      options.muteAudio,
    ]);
    const key =
      "dacho-upload:" +
      (options.fitnessCategory
        ? Array.from(
            new Uint8Array(
              await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(options.fitnessCategory + fingerprint),
              ),
            ),
            (byte) => byte.toString(16).padStart(2, "0"),
          ).join("")
        : fingerprint);
    const forget = () => {
      try {
        localStorage.removeItem(key);
      } catch {
        /* Optional storage. */
      }
    };
    let saved: unknown;
    try {
      saved = JSON.parse(localStorage.getItem(key) || "null");
    } catch {
      /* Optional resumability storage. */
    }

    let session: UploadStatus | undefined;
    if (
      saved &&
      typeof saved === "object" &&
      "uploadId" in saved &&
      typeof saved.uploadId === "string"
    ) {
      try {
        session = await apiJson<UploadStatus>("/uploads/" + saved.uploadId, {
          signal,
          cache: "no-store",
        });
      } catch (error) {
        // Only a missing or expired reservation permits starting from byte zero.
        if (!(error instanceof ApiError) || ![404, 410].includes(error.status))
          throw error;
        forget();
      }
    }
    signal.throwIfAborted();
    if (!session) {
      session = await apiJson<UploadStatus>("/uploads", {
        method: "POST",
        signal,
        body: JSON.stringify({
          name: file.name,
          type: file.type,
          size: file.size,
          ...options,
        }),
      });
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ uploadId: session.uploadId }),
        );
      } catch {
        /* Uploads work without local storage. */
      }
    }
    const endpoint = "/uploads/" + session.uploadId;
    const size = session.chunkSize ?? 8388608;
    let state: UploadResult = session;
    let attempts = 0;
    const readStatus = () =>
      apiJson<UploadStatus>(endpoint, { signal, cache: "no-store" });
    const recoverStatus = async (failure: unknown) => {
      let error = failure;
      while (!signal.aborted && canRetry(error) && ++attempts <= 3) {
        retry(attempts);
        await delay(1000 * attempts);
        try {
          return await readStatus();
        } catch (cause) {
          error = cause;
        }
      }
      if (error instanceof ApiError && error.status === 410) forget();
      throw error;
    };
    while (!state.complete) {
      signal.throwIfAborted();
      const offset = state.offset;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.size)
        throw new Error("Invalid upload offset.");
      progress(offset);
      try {
        if (offset === file.size) {
          if (state.processing) {
            await delay(2000);
            state = await readStatus();
          } else {
            state = await apiJson<UploadStatus>(endpoint + "/complete", {
              method: "POST",
              signal,
            });
          }
        } else {
          let chunk: ArrayBuffer;
          try {
            chunk = await file
              .slice(offset, Math.min(offset + size, file.size))
              .arrayBuffer();
          } catch {
            throw new Error(
              `${file.name} changed or is still syncing. Wait for it to finish, then select it again.`,
            );
          }
          signal.throwIfAborted();
          this.request = new XMLHttpRequest();
          state = await sendUploadChunk(
            this.request,
            session.uploadId,
            chunk,
            offset,
            (loaded) => progress(offset + loaded),
          );
          if (state.offset <= offset && !state.complete)
            throw new Error("Invalid upload offset.");
        }
        attempts = 0;
      } catch (error) {
        const remote = await recoverStatus(error);
        if (remote.offset !== offset || remote.complete || remote.processing)
          attempts = 0;
        state = remote;
      } finally {
        this.request = undefined;
      }
    }
    signal.throwIfAborted();
    forget();
    return state.file;
  }
}
