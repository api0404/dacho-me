import { open, stat } from "node:fs/promises";
import path from "node:path";
import { chunkSize, resolveMime, tempDir } from "../../shared/config.js";
import { areaFor, category, validated } from "../fitness-media/contracts.js";
import {
  authorizeMedia,
  permitsFitnessMime,
} from "../fitness-media/file-policy.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import type * as Models from "../../shared/types.js";
import { mutationBodySchema } from "../../shared/validation.js";

import type { FastifyInstance } from "fastify";
import { hashPassword, id } from "../../shared/security.js";
import type { ApiRoute } from "../../shared/types.js";
import { canStartUpload, uploadPolicy } from "./access.js";
import { epochMillis, fileColumns, publicRecord } from "./records.js";
import { expiryFrom, finalize, reserveCapacity } from "./storage.js";
import { receiveUploadChunk, parseMultipart } from "./uploads.js";

async function fitnessUpload(user: string, value: string | null | undefined) {
  if (value == null) return null;
  const kind = validated(category, value);
  await authorizeMedia(user, areaFor(kind));
  return kind;
}

async function pendingFor(uploadId: string, user: string, lock = false) {
  const {
    rows: [pending],
  } = await postgresConnection().query<Models.PendingUpload>(
    `
    SELECT id,user_id,temp_name,original_name,mime,expected_size::float8 AS expected_size,received_size::float8 AS received_size,
      ${epochMillis("created_at")} AS created_at,${epochMillis("expires_at")} AS expires_at,visibility,password_hash,
      transcode::int AS transcode,keep_location::int AS keep_location,mute_audio::int AS mute_audio,fitness_category
    FROM library.pending_uploads WHERE id=$1 AND user_id=$2 ${lock ? "FOR UPDATE" : ""}
  `,
    [uploadId, user],
  );
  return pending;
}
const completeResponse = (
  uploadId: string,
  offset: number,
  record: Models.FileRecord,
) => ({ uploadId, offset, complete: true, file: publicRecord(record) });

async function completedUpload(uploadId: string, user: string) {
  const {
    rows: [record],
  } = await postgresConnection().query<
    Models.FileRecord & { upload_size: number; fitness_category: string | null }
  >(
    `
    SELECT ${fileColumns}, c.size::float8 AS upload_size,c.fitness_category,c.duplicate FROM library.completed_uploads c
    JOIN library.files f ON (f.user_id,f.id)=(c.user_id,c.file_id)
    WHERE c.id=$1 AND c.user_id=$2 AND c.created_at>CURRENT_TIMESTAMP-interval '24 hours'
      AND f.status='ready' AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)
  `,
    [uploadId, user],
  );
  if (!record) return;
  await fitnessUpload(user, record.fitness_category);
  return completeResponse(uploadId, record.upload_size, record);
}

const processing = new Map<
  string,
  Promise<ReturnType<typeof completeResponse>>
>();
function recordCompletion(
  pending: Models.PendingUpload,
  file: Models.FileRecord,
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query(
      `
      INSERT INTO library.completed_uploads (id,user_id,file_id,fitness_category,size,created_at,duplicate)
      VALUES ($1,$2,$3,$4,$5,CURRENT_TIMESTAMP,$6)
    `,
      [
        pending.id,
        pending.user_id,
        file.id,
        pending.fitness_category,
        pending.expected_size,
        file.duplicate === true,
      ],
    );
    await db.query(
      "DELETE FROM library.pending_uploads WHERE id=$1 AND user_id=$2",
      [pending.id, pending.user_id],
    );
  });
}

function finishUpload(pending: Models.PendingUpload) {
  const existing = processing.get(pending.id);
  if (existing) return existing;
  const finish = (async () => {
    const temporary = path.join(tempDir, pending.temp_name);
    try {
      if ((await stat(temporary)).size !== pending.expected_size)
        throw new HttpError(409, "The staged upload size does not match.");
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        await postgresConnection().query(
          "DELETE FROM library.pending_uploads WHERE id=$1 AND user_id=$2",
          [pending.id, pending.user_id],
        );
        throw new HttpError(
          410,
          "The staged upload expired. Select the file again or retry.",
        );
      }
      throw error;
    }
    const record = await finalize({
      temporary,
      originalName: pending.original_name,
      mime: pending.mime,
      size: pending.expected_size,
      visibility: pending.visibility,
      expiresAt: pending.expires_at,
      passwordHash: pending.password_hash,
      userId: pending.user_id,
      transcode: Boolean(pending.transcode),
      keepLocation: Boolean(pending.keep_location),
      muteAudio: Boolean(pending.mute_audio),
    });
    await recordCompletion(pending, record);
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
      const policy = await uploadPolicy(principal.id);
      const body = request.body;
      const fitness = await fitnessUpload(principal.id, body.fitnessCategory);
      const size = Number(body.size);
      const mime = resolveMime(
        String(body.type || ""),
        String(body.name || ""),
      );
      if (!Number.isSafeInteger(size) || size <= 0) {
        response.code(400).send({ error: "The file is empty or invalid." });
        return;
      }
      if (
        fitness &&
        !permitsFitnessMime(mime, fitness, body.transcode === true)
      )
        throw new HttpError(422, "Choose a supported fitness media file.");
      const visibility =
        !fitness &&
        ["public", "private", "protected"].includes(body.visibility || "")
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
      const expiry = fitness
        ? null
        : expiryFrom(body.expiry ?? policy.defaultExpiry);
      await reserveCapacity(
        size,
        () =>
          postgresConnection().query(
            `
        INSERT INTO library.pending_uploads (id,temp_name,original_name,mime,expected_size,created_at,visibility,expires_at,
          password_hash,user_id,transcode,keep_location,mute_audio,fitness_category)
        VALUES ($1,$2,$3,$4,$5,CURRENT_TIMESTAMP,$6,$7,$8,$9,$10,$11,$12,$13)
      `,
            [
              uploadId,
              tempName,
              path.basename(String(body.name || "upload")).slice(0, 240),
              mime,
              size,
              visibility,
              expiry === null ? null : new Date(expiry),
              pendingPasswordHash,
              principal.id,
              body.transcode === true,
              !fitness && body.keepLocation === true,
              body.muteAudio === true,
              fitness,
            ],
          ),
        policy.maxBytes,
      );
      try {
        const handle = await open(pendingPath, "wx", 0o600);
        await handle.close();
      } catch (error) {
        await postgresConnection().query(
          "DELETE FROM library.pending_uploads WHERE id=$1 AND user_id=$2",
          [uploadId, principal.id],
        );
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
      const pending = await pendingFor(request.params.id, principal.id);
      if (!pending) {
        const completed = await completedUpload(
          request.params.id,
          principal.id,
        );
        if (!completed) throw new HttpError(404, "Upload not found.");
        return completed;
      }
      await fitnessUpload(principal.id, pending.fitness_category);
      return {
        uploadId: pending.id,
        offset: pending.received_size,
        size: pending.expected_size,
        chunkSize,
        processing: processing.has(pending.id),
      };
    },
  );

  app.post<ApiRoute>("/uploads/:id/complete", async (request) => {
    const user = request.principal!.id;
    const pending = await pendingFor(request.params.id, user);
    if (!pending) {
      const completed = await completedUpload(request.params.id, user);
      if (!completed) throw new HttpError(404, "Upload not found.");
      return completed;
    }
    await fitnessUpload(user, pending.fitness_category);
    if (pending.received_size !== pending.expected_size)
      throw new HttpError(409, "The upload still needs more data.");
    return finishUpload(pending);
  });

  app.put<ApiRoute>(
    "/uploads/:id",
    { bodyLimit: 16 * 1024 },
    async (request, response) => {
      const principal = request.principal!;
      const uploadId = request.params.id;
      const offset = Number(request.headers["upload-offset"]);
      const usable = async (pending: Models.PendingUpload | undefined) => {
        if (!pending) return { state: "missing" } as const;
        await fitnessUpload(principal.id, pending.fitness_category);
        return offset !== pending.received_size ||
          pending.received_size === pending.expected_size
          ? ({ state: "conflict", offset: pending.received_size } as const)
          : ({ state: "ready", pending } as const);
      };
      const before = await usable(await pendingFor(uploadId, principal.id));
      const appended =
        before.state !== "ready"
          ? before
          : await receiveUploadChunk(
              request,
              before.pending,
              offset,
              (append) =>
                inTransaction(postgresPool(), async (db) => {
                  // The upload may have changed while the chunk arrived.
                  const locked = await usable(
                    await pendingFor(uploadId, principal.id, true),
                  );
                  if (locked.state !== "ready") return locked;
                  const received = await append(locked.pending);
                  await db.query(
                    "UPDATE library.pending_uploads SET received_size=$1,created_at=CURRENT_TIMESTAMP WHERE id=$2 AND user_id=$3",
                    [received, uploadId, principal.id],
                  );
                  return {
                    state: "appended",
                    pending: locked.pending,
                    received,
                  } as const;
                }),
            );
      if (appended.state === "missing") {
        const completed = await completedUpload(uploadId, principal.id);
        if (!completed) throw new HttpError(404, "Upload not found.");
        return completed;
      }
      if (appended.state === "conflict")
        return response
          .code(409)
          .send({ error: "Upload offset mismatch.", offset: appended.offset });
      if (appended.received < appended.pending.expected_size)
        return { uploadId, offset: appended.received, complete: false };
      return response.code(201).send(await finishUpload(appended.pending));
    },
  );
}
