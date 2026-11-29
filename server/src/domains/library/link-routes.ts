import type { FastifyInstance } from "fastify";
import type { ApiRoute } from "../../shared/types.js";
import { mutationBodySchema } from "../../shared/validation.js";
import {
  createLink,
  deleteLink,
  listLinks,
  updateLink,
} from "./link-service.js";
export async function registerLinkRoutes(app: FastifyInstance) {
  app.get<ApiRoute>(
    "/links",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply.code(200).send(await listLinks(request.principal!)),
  );
  app.post<ApiRoute>(
    "/links",
    { bodyLimit: 8192, schema: { body: mutationBodySchema } },
    async (request, reply) =>
      reply.code(201).send(await createLink(request.principal!, request.body)),
  );
  app.patch<ApiRoute>(
    "/links/:id",
    { bodyLimit: 8192, schema: { body: mutationBodySchema } },
    async (request, reply) =>
      reply
        .code(200)
        .send(
          await updateLink(request.principal!, request.body, request.params.id),
        ),
  );
  app.delete<ApiRoute>(
    "/links/:id",
    { bodyLimit: 16 * 1024 },
    async (request, reply) =>
      reply
        .code(200)
        .send(await deleteLink(request.principal!, request.params.id)),
  );
}
