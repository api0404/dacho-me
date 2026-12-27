import type { IncomingMessage } from "node:http";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { badRequest, HttpError } from "../../shared/errors.js";

export const maxHeicBytes = 25 * 1024 * 1024;
const heifBrands = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "mif1",
  "msf1",
]);

export const isHeic = (buffer: Buffer) => {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 12 ||
    buffer.subarray(4, 8).toString("ascii") !== "ftyp"
  )
    return false;
  for (let offset = 8; offset + 4 <= Math.min(buffer.length, 64); offset += 4) {
    if (heifBrands.has(buffer.subarray(offset, offset + 4).toString("ascii")))
      return true;
  }
  return false;
};

export const readHeicRequest = async (request: IncomingMessage) => {
  const length = Number(request.headers["content-length"]);
  if (!Number.isSafeInteger(length) || length <= 0)
    throw new HttpError(411, "A valid Content-Length header is required.");
  if (length > maxHeicBytes)
    throw new HttpError(413, "HEIC images must be 25 MB or smaller.");
  const chunks = [];
  let received = 0;
  for await (const chunk of request) {
    received += chunk.length;
    if (received > maxHeicBytes || received > length)
      throw new HttpError(413, "HEIC image is too large.");
    chunks.push(chunk);
  }
  if (received !== length)
    throw badRequest("HEIC upload length did not match Content-Length.");
  const buffer = Buffer.concat(chunks);
  if (!isHeic(buffer))
    throw badRequest("The selected file is not a valid HEIC or HEIF image.");
  return buffer;
};

let conversionQueue: Promise<unknown> = Promise.resolve();
export const convertHeicToJpeg = (buffer: Buffer) => {
  const operation = conversionQueue.then(
    () =>
      new Promise<Buffer>((resolve, reject) => {
        const input = Uint8Array.from(buffer);
        const worker = new Worker(
          new URL("./heic-worker.js", import.meta.url),
          {
            workerData: input,
            transferList: [input.buffer],
            resourceLimits: { maxOldGenerationSizeMb: 512 },
          },
        );
        const timeout = setTimeout(() => {
          void worker.terminate();
          reject(badRequest("HEIC conversion took too long."));
        }, 90_000);
        worker.once("message", (message) => {
          clearTimeout(timeout);
          void worker.terminate();
          if (message.error) reject(badRequest(message.error));
          else resolve(Buffer.from(message.jpeg));
        });
        worker.once("error", (error) => {
          clearTimeout(timeout);
          console.error("HEIC worker error:", error);
          reject(badRequest("This HEIC image could not be decoded."));
        });
        worker.once("exit", (code) => {
          if (code && code !== 1) {
            clearTimeout(timeout);
            reject(badRequest("This HEIC image could not be decoded."));
          }
        });
      }),
  );
  conversionQueue = operation.catch(() => undefined);
  return operation;
};

export const jpegNameFor = (filename: string) => {
  const stem = path
    .basename(String(filename || "photo"))
    .replace(/\.(?:heic|heif)$/i, "")
    .replace(/[\u0000-\u001f]/g, "")
    .trim()
    .slice(0, 220);
  return `${!stem || /^\.+$/.test(stem) ? "photo" : stem}.jpg`;
};
