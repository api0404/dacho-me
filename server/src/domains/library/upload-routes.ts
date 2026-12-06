import { open } from "node:fs/promises";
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
    async (request, response) => {
      const principal = request.principal!;
      const pending = db
        .prepare<unknown[], Models.PendingUpload>(
          "SELECT * FROM pending_uploads WHERE id=? AND user_id=?",
        )
        .get(request.params.id, principal.id);
      if (!pending) {
        response.code(404).send({ error: "Upload not found." });
        return;
      }
      fitnessUpload(principal.id, pending.fitness_category);
      response.code(200).send({
        uploadId: pending.id,
        offset: pending.received_size,
        size: pending.expected_size,
        chunkSize,
      });
      return;
    },
  );
  app.put<ApiRoute>(
    "/uploads/:id",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const principal = request.principal!;
      const pending = db
        .prepare<unknown[], Models.PendingUpload>(
          "SELECT * FROM pending_uploads WHERE id=? AND user_id=?",
        )
        .get(request.params.id, principal.id);
      if (!pending) {
        response.code(404).send({ error: "Upload not found." });
        return;
      }
      fitnessUpload(principal.id, pending.fitness_category);
      const offset = Number(request.headers["upload-offset"]);
      if (offset !== pending.received_size) {
        response.code(409).send({
          error: "Upload offset mismatch.",
          offset: pending.received_size,
        });
        return;
      }
      const received = await appendUploadChunk(request, pending, offset);
      db.prepare("UPDATE pending_uploads SET received_size=? WHERE id=?").run(
        received,
        pending.id,
      );
      if (received < pending.expected_size) {
        response.code(200).send({
          uploadId: pending.id,
          offset: received,
          complete: false,
        });
        return;
      }
      const record = await finalize({
        temporary: path.join(tempDir, pending.temp_name),
        originalName: pending.original_name,
        mime: pending.mime,
        size: pending.expected_size,
        visibility: pending.visibility,
        expiresAt: pending.expires_at,
        passwordHash: pending.password_hash,
        userId: principal.id,
        transcode: Boolean(pending.transcode),
        keepLocation: Boolean(pending.keep_location),
        muteAudio: Boolean(pending.mute_audio),
      });
      db.prepare("DELETE FROM pending_uploads WHERE id=?").run(pending.id);
      response.code(201).send({
        uploadId: pending.id,
        offset: received,
        complete: true,
        file: publicRecord(record),
      });
      return;
    },
  );
}
