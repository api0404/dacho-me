import type { FastifyInstance } from "fastify";
import type { ApiRoute } from "../../shared/types.js";
import { mutationBodySchema } from "../../shared/validation.js";
import {
  addCollectionFile,
  createCollection,
  deleteCollection,
  listCollections,
  removeCollectionFile,
  updateCollection,
} from "./collection-service.js";
export async function registerCollectionRoutes(app: FastifyInstance) {
  app.get<ApiRoute>(
    "/bundles",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply.code(200).send(await listCollections(request.principal!)),
  );
  app.post<ApiRoute>(
    "/bundles",
    { bodyLimit: 64 * 1024, schema: { body: mutationBodySchema } },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await createCollection(
            request.principal!,
            request.body,
          ),
        ),
  );
  app.post<ApiRoute>(
    "/bundles/:id/files",
    { bodyLimit: 16 * 1024, schema: { body: mutationBodySchema } },
    async (request, reply) =>
      reply
        .code(200)
        .send(
          await addCollectionFile(
            request.principal!,
            request.body,
            request.params.id,
          ),
        ),
  );
  app.delete<ApiRoute>(
    "/bundles/:id/files/:fileId",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply
        .code(200)
        .send(
          await removeCollectionFile(
            request.principal!,
            request.params.id,
            request.params.fileId,
          ),
        ),
  );
  app.patch<ApiRoute>(
    "/bundles/:id",
    { bodyLimit: 16 * 1024, schema: { body: mutationBodySchema } },
    async (request, reply) =>
      reply
        .code(200)
        .send(
          await updateCollection(
            request.principal!,
            request.body,
            request.params.id,
          ),
        ),
  );
  app.delete<ApiRoute>(
    "/bundles/:id",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply
        .code(200)
        .send(await deleteCollection(request.principal!, request.params.id)),
  );
}
