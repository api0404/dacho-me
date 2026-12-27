import Busboy from "busboy";
import type { FastifyRequest } from "fastify";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { chunkSize, resolveMime, tempDir } from "../../shared/config.js";
import { postgresConnection } from "../../shared/postgres.js";
import { badRequest, conflict, HttpError } from "../../shared/errors.js";
import { hashPassword, id } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";
import { expiryFrom, finalize, reserveCapacity } from "./storage.js";

import {
  convertHeicToJpeg,
  isHeic,
  jpegNameFor,
  maxHeicBytes,
} from "../media/heic.js";
import { uploadPolicy } from "./access.js";

export const parseMultipart = async (
  request: FastifyRequest,
  principal: Models.Principal,
) => {
  const { maxBytes, defaultExpiry } = await uploadPolicy(principal.id);
  const contentLength = Number(request.headers["content-length"]);
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0)
    throw new HttpError(411, "A valid Content-Length header is required.");
  if (contentLength > maxBytes + 1024 * 1024)
    throw new HttpError(413, "The upload request is too large.");

  const reservationId = id();
  const temporaryName = `${reservationId}.multipart`;
  const temporary = path.join(tempDir, temporaryName);
  await reserveCapacity(
    contentLength,
    () =>
      postgresConnection().query(
        `
    INSERT INTO library.pending_uploads (id,temp_name,original_name,mime,expected_size,created_at,visibility,user_id)
    VALUES ($1,$2,'multipart upload','application/octet-stream',$3,CURRENT_TIMESTAMP,'private',$4)
  `,
        [reservationId, temporaryName, contentLength, principal.id],
      ),
    maxBytes + 1024 * 1024,
  );

  try {
    const parsed = await new Promise<ParsedUpload>((resolve, reject) => {
      let originalName = "upload";
      let mime = "application/octet-stream";
      let bytes = 0;
      let filePromise: Promise<void> | undefined;
      let truncated = false;
      let visibility: Models.Visibility = "private";
      let expiry = defaultExpiry;
      let accessPassword = "";
      let transcode = false;
      let keepLocation = false;
      let muteAudio = false;
      const parser = Busboy({
        headers: request.headers,
        limits: {
          files: 1,
          fileSize: maxBytes + 1,
          fields: 8,
          fieldSize: 1024,
          parts: 10,
        },
      });
      const fail = (error: unknown) => reject(error);
      request.raw.once("aborted", () =>
        fail(badRequest("Upload interrupted.")),
      );
      parser.on("field", (name, value) => {
        if (name === "visibility")
          visibility = ["public", "private", "protected"].includes(value)
            ? (value as Models.Visibility)
            : "private";
        if (name === "expiry") expiry = value;
        if (name === "password") accessPassword = value;
        if (name === "transcode") transcode = value === "true";
        if (name === "keepLocation") keepLocation = value === "true";
        if (name === "muteAudio") muteAudio = value === "true";
      });
      parser.on("file", (_name, stream, info) => {
        originalName = info.filename ?? originalName;
        mime = info.mimeType;
        stream.on("data", (piece) => {
          bytes += piece.length;
        });
        stream.on("limit", () => {
          truncated = true;
        });
        filePromise = pipeline(
          stream,
          createWriteStream(temporary, { flags: "wx", mode: 0o600 }),
        );
        filePromise.catch(() => undefined);
      });
      parser.on("error", fail);
      const complete = async () => {
        try {
          await filePromise;
          if (!filePromise || truncated || bytes > maxBytes || !bytes)
            throw badRequest("No valid file was received.");
          mime = resolveMime(mime, originalName);
          if (!["public", "private", "protected"].includes(visibility))
            visibility = "private";
          if (visibility === "protected" && accessPassword.length < 10)
            throw badRequest(
              "Protected links need a password of at least 10 characters.",
            );
          resolve({
            originalName,
            mime,
            bytes,
            visibility,
            expiry,
            accessPassword,
            transcode,
            keepLocation,
            muteAudio,
          });
        } catch (error) {
          reject(error);
        }
      };
      parser.on("finish", () => void complete());
      request.raw.pipe(parser);
    });
    const passwordHash =
      parsed.visibility === "protected"
        ? await hashPassword(parsed.accessPassword)
        : null;
    if (
      /^image\/(?:heic|heif)(?:-sequence)?$/i.test(parsed.mime) ||
      /\.(?:heic|heif)$/i.test(parsed.originalName)
    ) {
      if (parsed.bytes > maxHeicBytes)
        throw new HttpError(413, "HEIC images must be 25 MB or smaller.");
      const source = await readFile(temporary);
      if (!isHeic(source))
        throw badRequest(
          "The selected file is not a valid HEIC or HEIF image.",
        );
      const jpeg = await convertHeicToJpeg(source);
      if (jpeg.length > maxBytes)
        throw new HttpError(
          413,
          "The converted JPEG exceeds the upload size limit.",
        );
      if (jpeg.length > contentLength) {
        await reserveCapacity(
          jpeg.length - contentLength,
          () =>
            postgresConnection().query(
              "UPDATE library.pending_uploads SET expected_size=$1 WHERE id=$2",
              [jpeg.length, reservationId],
            ),
          maxBytes,
        );
      }
      await writeFile(temporary, jpeg, { flag: "r+" });
      await truncate(temporary, jpeg.length);
      parsed.originalName = jpegNameFor(parsed.originalName);
      parsed.mime = "image/jpeg";
      parsed.bytes = jpeg.length;
    }
    return await finalize({
      temporary,
      originalName: parsed.originalName,
      mime: parsed.mime,
      size: parsed.bytes,
      visibility: parsed.visibility,
      expiresAt: expiryFrom(parsed.expiry),
      passwordHash,
      userId: principal.id,
      transcode: parsed.transcode,
      keepLocation: parsed.keepLocation,
      muteAudio: parsed.muteAudio,
    });
  } finally {
    await postgresConnection().query(
      "DELETE FROM library.pending_uploads WHERE id=$1",
      [reservationId],
    );
    await rm(temporary, { force: true });
  }
};

const activeUploads = new Set<string>();
// Receives the chunk before calling commit, so a slow client never holds a
// database connection. commit must call append with the locked upload.
export const receiveUploadChunk = async <T>(
  request: FastifyRequest,
  pending: Models.PendingUpload,
  offset: number,
  commit: (
    append: (locked: Models.PendingUpload) => Promise<number>,
  ) => Promise<T>,
): Promise<T> => {
  if (activeUploads.has(pending.id))
    throw conflict("Another chunk is already being written for this upload.");
  const contentLength = Number(request.headers["content-length"]);
  const remaining = pending.expected_size - offset;
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0)
    throw new HttpError(411, "A valid Content-Length header is required.");
  if (contentLength > chunkSize || contentLength > remaining)
    throw badRequest("Chunk size exceeds the remaining upload size.");

  activeUploads.add(pending.id);
  const chunk = path.join(tempDir, `${pending.id}.${id()}.chunk`);
  let written = 0;
  try {
    const counter = new Transform({
      transform(piece, _encoding, callback) {
        written += piece.length;
        if (written > contentLength)
          callback(badRequest("Chunk is larger than Content-Length."));
        else callback(null, piece);
      },
    });
    await pipeline(
      request.raw,
      counter,
      createWriteStream(chunk, { flags: "wx", mode: 0o600 }),
    );
    if (written !== contentLength)
      throw badRequest("Chunk length does not match Content-Length.");
    return await commit((locked) =>
      appendChunk(locked, offset, chunk, written),
    );
  } finally {
    await rm(chunk, { force: true });
    activeUploads.delete(pending.id);
  }
};

async function appendChunk(
  pending: Models.PendingUpload,
  offset: number,
  chunk: string,
  size: number,
) {
  const destination = path.join(tempDir, pending.temp_name);
  try {
    // Drop bytes from an earlier attempt that was not committed.
    await truncate(destination, pending.received_size);
    await pipeline(
      createReadStream(chunk),
      createWriteStream(destination, { flags: "r+", start: offset }),
    );
    const received = offset + size;
    if ((await stat(destination)).size !== received)
      throw new Error("Upload size verification failed.");
    return received;
  } catch (error) {
    await truncate(destination, pending.received_size).catch(() => undefined);
    throw error;
  }
}

interface ParsedUpload {
  originalName: string;
  mime: string;
  bytes: number;
  visibility: Models.Visibility;
  expiry: string;
  accessPassword: string;
  transcode: boolean;
  keepLocation: boolean;
  muteAudio: boolean;
}
