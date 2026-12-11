import { ApiError } from "../../shared/api";
import { recoverBrowserSession } from "../../shared/session";
import type { FileRecord } from "../../shared/types";

export async function convertHeic(file: File, signal?: AbortSignal) {
  const endpoint = "/api/media/convert-heic";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name || "photo.heic"),
    },
    body: file,
    signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data?.error || data?.message;
    if (
      await recoverBrowserSession(
        endpoint,
        response.status,
        data?.code,
        message,
      )
    )
      throw new Error("Sign in again to continue.");
    throw new Error(message || "HEIC conversion failed.");
  }
  const name = `${String(file.name || "photo").replace(/\.(?:heic|heif)$/i, "")}.jpg`;
  return new File([await response.blob()], name, {
    type: "image/jpeg",
    lastModified: file.lastModified || Date.now(),
  });
}

type ChunkResult =
  | { offset: number; complete?: false }
  | { offset: number; complete: true; file: FileRecord };

export function sendUploadChunk(
  request: XMLHttpRequest,
  uploadId: string,
  chunk: ArrayBuffer,
  offset: number,
  onProgress: (loaded: number) => void,
) {
  return new Promise<ChunkResult>((resolve, reject) => {
    request.open("PUT", `/api/uploads/${uploadId}`);
    request.setRequestHeader("Upload-Offset", String(offset));
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = async () => {
      let data;
      try {
        data = JSON.parse(request.responseText);
      } catch {}
      if (request.status >= 200 && request.status < 300) {
        if (data && Number.isFinite(Number(data.offset)))
          resolve(data as ChunkResult);
        else
          reject(new ApiError("Upload response did not include an offset.", 0));
        return;
      }
      try {
        const recovered = await recoverBrowserSession(
          "/api/uploads",
          request.status,
          data?.code,
          data?.message || data?.error,
        );
        reject(
          new ApiError(
            recovered
              ? "Sign in again to continue."
              : data?.error || `Upload failed (${request.status})`,
            request.status,
          ),
        );
      } catch (error) {
        reject(error);
      }
    };
    request.onerror = () => reject(new ApiError("Connection interrupted.", 0));
    request.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
    request.send(chunk);
  });
}
