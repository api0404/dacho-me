import type { FastifyInstance } from "fastify";
import type { ApiRoute } from "../../shared/types.js";
import { mutationBodySchema } from "../../shared/validation.js";
import { deleteFile, listFiles, updateFiles } from "./file-service.js";
export async function registerFileRoutes(app: FastifyInstance) {
  app.get<ApiRoute>(
    "/files",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply
        .code(200)
        .send(
          await listFiles(
            request.principal!,
            new URL(request.url, "http://localhost").searchParams,
          ),
        ),
  );
  app.patch<ApiRoute>(
    "/files",
    { bodyLimit: 64 * 1024, schema: { body: mutationBodySchema } },
    async (request, reply) =>
      reply.code(200).send(await updateFiles(request.principal!, request.body)),
  );
  app.delete<ApiRoute>(
    "/files/:id",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply
        .code(200)
        .send(await deleteFile(request.principal!, request.params.id)),
  );
}
