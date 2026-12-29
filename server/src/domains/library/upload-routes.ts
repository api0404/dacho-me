import { chunkSize } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { mutationBodySchema } from "../../shared/validation.js";

import type { FastifyInstance } from "fastify";
import type { ApiRoute } from "../../shared/types.js";
import { canStartUpload } from "./access.js";
import { publicRecord } from "./records.js";
import {
  appendUpload,
  completedUpload,
  finishUpload,
  fitnessUpload,
  isProcessing,
  pendingFor,
  startUpload,
} from "./upload-sessions.js";
import { parseMultipart } from "./uploads.js";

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
      const uploadId = await startUpload(principal.id, request.body);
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
        processing: isProcessing(pending.id),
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
      const appended = await appendUpload(
        principal.id,
        uploadId,
        offset,
        request.raw,
        Number(request.headers["content-length"]),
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
