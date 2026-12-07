import { open, stat } from "node:fs/promises";
import path from "node:path";
import { chunkSize, resolveMime, tempDir } from "../../shared/config.js";
import { areaFor, category, validated } from "../fitness-media/contracts.js";
import { authorizeMedia, permitsFitnessMime } from "../fitness-media/file-policy.js";
import { HttpError } from "../../shared/errors.js";
import { db } from "../../shared/database.js";
import type * as Models from "../../shared/types.js";
import { mutationBodySchema } from "../../shared/validation.js";

import type { FastifyInstance } from "fastify";
import { hashPassword, id, now } from "../../shared/security.js";
import type { ApiRoute } from "../../shared/types.js";
import { canStartUpload, uploadPolicy } from "./access.js";
import { publicRecord } from "./records.js";
import { expiryFrom, finalize, reserveCapacity } from "./storage.js";
import { appendUploadChunk, parseMultipart } from "./uploads.js";

function fitnessUpload(user: string, value: string | null | undefined) {
  if (value == null) return null;
  const kind = validated(category, value);
  authorizeMedia(user, areaFor(kind));
  return kind;
}

const pendingFor = db.prepare<[string, string], Models.PendingUpload>(
  "SELECT * FROM pending_uploads WHERE id=? AND user_id=?",
);
const receiptFor = db.prepare<[string, string, number, number], Models.FileRecord & { upload_size: number; fitness_category: string | null }>(`
  SELECT f.*, c.size AS upload_size, c.fitness_category FROM completed_uploads c
  JOIN files f ON f.id=c.file_id AND f.user_id=c.user_id
  WHERE c.id=? AND c.user_id=? AND c.created_at>? AND (f.expires_at IS NULL OR f.expires_at>?)
`);
const completeResponse = (uploadId: string, offset: number, record: Models.FileRecord) =>
  ({ uploadId, offset, complete: true, file: publicRecord(record) });

function completedUpload(uploadId: string, user: string) {
  const stamp = now();
  const record = receiptFor.get(uploadId, user, stamp - 86400000, stamp);
  if (!record) return;
  fitnessUpload(user, record.fitness_category);
  return completeResponse(uploadId, record.upload_size, record);
}

const processing = new Map<string, Promise<ReturnType<typeof completeResponse>>>();
const recordCompletion = db.transaction((pending: Models.PendingUpload, fileId: string) => {
  db.prepare("INSERT INTO completed_uploads (id,user_id,file_id,fitness_category,size,created_at) VALUES (?,?,?,?,?,?)")
    .run(pending.id, pending.user_id, fileId, pending.fitness_category, pending.expected_size, now());
  db.prepare("DELETE FROM pending_uploads WHERE id=?").run(pending.id);
});

function finishUpload(pending: Models.PendingUpload) {
  const existing = processing.get(pending.id);
  if (existing) return existing;
  const finish = (async () => {
    const temporary = path.join(tempDir, pending.temp_name);
    try {
      if ((await stat(temporary)).size !== pending.expected_size)
        throw new HttpError(409, "The staged upload size does not match.");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        db.prepare("DELETE FROM pending_uploads WHERE id=?").run(pending.id);
        throw new HttpError(410, "The staged upload expired. Select the file again or retry.");
      }
      throw error;
    }
    const record = await finalize({
      temporary, originalName: pending.original_name, mime: pending.mime, size: pending.expected_size,
      visibility: pending.visibility, expiresAt: pending.expires_at, passwordHash: pending.password_hash,
      userId: pending.user_id, transcode: Boolean(pending.transcode), keepLocation: Boolean(pending.keep_location),
      muteAudio: Boolean(pending.mute_audio),
    });
    recordCompletion.immediate(pending, record.id);
    return completeResponse(pending.id, pending.expected_size, record);
  })().finally(() => processing.delete(pending.id));
  processing.set(pending.id, finish);
  return finish;
}

export async function registerUploadRoutes(app: FastifyInstance) {
  app.post<ApiRoute>(
    "/upload",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const principal = request.principal!;

      if (!canStartUpload(principal.id)) {
        response.code(429).send({ error: "Hourly upload limit reached." });
        return;
      }
      response
        .code(201)
        .send(publicRecord(await parseMultipart(request, principal)));
      return;
    },
  );
  app.post<ApiRoute>(
    "/uploads",
    { bodyLimit: 16 * 1024, schema: { body: mutationBodySchema } },
    async (request, response) => {
      const principal = request.principal!;

      if (!canStartUpload(principal.id)) {
        response.code(429).send({ error: "Hourly upload limit reached." });
        return;
      }
      const policy = uploadPolicy(principal.id);
      const body = request.body;
      const fitness = fitnessUpload(principal.id, body.fitnessCategory);
      const size = Number(body.size);
      const mime = resolveMime(
        String(body.type || ""),
        String(body.name || ""),
      );
      if (!Number.isSafeInteger(size) || size <= 0) {
        response.code(400).send({ error: "The file is empty or invalid." });
        return;
      }
      if (fitness && !permitsFitnessMime(mime, fitness, body.transcode === true))
        throw new HttpError(422, "Choose a supported fitness media file.");
      const visibility = !fitness && ["public", "private", "protected"].includes(
        body.visibility || "",
      )
        ? body.visibility!
        : "private";
      if (
        visibility === "protected" &&
        String(body.password || "").length < 10
      ) {
        response.code(400).send({
          error: "Protected links need a password of at least 10 characters.",
        });
        return;
      }
      const uploadId = id();
      const tempName = `${uploadId}.part`;
      const pendingPath = path.join(tempDir, tempName);
      const pendingPasswordHash =
        visibility === "protected"
          ? await hashPassword(String(body.password))
          : null;
      await reserveCapacity(size, () =>
        db
          .prepare(
            "INSERT INTO pending_uploads (id,temp_name,original_name,mime,expected_size,created_at,visibility,expires_at,password_hash,user_id,transcode,keep_location,mute_audio,fitness_category) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .run(
            uploadId,
            tempName,
            path.basename(String(body.name || "upload")).slice(0, 240),
            mime,
            size,
            now(),
            visibility,
            fitness ? null : expiryFrom(body.expiry ?? policy.defaultExpiry),
            pendingPasswordHash,
            principal.id,
            body.transcode ? 1 : 0,
            !fitness && body.keepLocation === true ? 1 : 0,
            body.muteAudio === true ? 1 : 0,
            fitness,
          ),
        policy.maxBytes,
      );
      try {
        const handle = await open(pendingPath, "wx", 0o600);
        await handle.close();
      } catch (error) {
        db.prepare("DELETE FROM pending_uploads WHERE id=?").run(uploadId);
        throw error;
      }
      response.code(201).send({ uploadId, offset: 0, chunkSize });
      return;
    },
  );
  app.get<ApiRoute>(
    "/uploads/:id",
    { bodyLimit: 16 * 1024 },
    async (request) => {
      const principal = request.principal!;
      const pending = pendingFor.get(request.params.id, principal.id);
      if (!pending) {
        const completed = completedUpload(request.params.id, principal.id);
        if (!completed) throw new HttpError(404, "Upload not found.");
        return completed;
      }
      fitnessUpload(principal.id, pending.fitness_category);
      return {
        uploadId: pending.id, offset: pending.received_size, size: pending.expected_size, chunkSize,
        processing: processing.has(pending.id),
      };
    },
  );

  app.post<ApiRoute>("/uploads/:id/complete", async request => {
    const user = request.principal!.id;
    const pending = pendingFor.get(request.params.id, user);
    if (!pending) {
      const completed = completedUpload(request.params.id, user);
      if (!completed) throw new HttpError(404, "Upload not found.");
      return completed;
    }
    fitnessUpload(user, pending.fitness_category);
    if (pending.received_size !== pending.expected_size)
      throw new HttpError(409, "The upload still needs more data.");
    return finishUpload(pending);
  });

  app.put<ApiRoute>(
    "/uploads/:id",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const principal = request.principal!;
      const pending = pendingFor.get(request.params.id, principal.id);
      if (!pending) {
        const completed = completedUpload(request.params.id, principal.id);
        if (!completed) throw new HttpError(404, "Upload not found.");
        return completed;
      }
      fitnessUpload(principal.id, pending.fitness_category);
      const offset = Number(request.headers["upload-offset"]);
      if (offset !== pending.received_size || pending.received_size === pending.expected_size) {
        return response.code(409).send({ error: "Upload offset mismatch.", offset: pending.received_size });
      }
      const received = await appendUploadChunk(request, pending, offset);
      db.prepare("UPDATE pending_uploads SET received_size=?,created_at=? WHERE id=?").run(received, now(), pending.id);
      if (received < pending.expected_size)
        return { uploadId: pending.id, offset: received, complete: false };
      const completed = await finishUpload(pending);
      return response.code(201).send(completed);
    },
  );
}
