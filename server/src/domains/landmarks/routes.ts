import type { FastifyInstance } from "fastify";
import { streamParser } from "../../shared/streams.js";
import type { ApiRoute } from "../../shared/types.js";
import { mutationBodySchema } from "../../shared/validation.js";
import { requireBrowser, requireModule } from "../identity/authorization.js";
import { MorphWorker } from "./morph-worker.js";
import { morphBodySchema, renderMorph, type MorphRequest } from "./morph.js";
import {
  addLandmarkProjectView,
  createLandmarkProject,
  deleteLandmarkProject,
  duplicateLandmarkProject,
  getLandmarkProject,
  listLandmarkProjects,
  replaceLandmarkProjectView,
  serveLandmarkImage,
  updateLandmarkProject,
} from "./service.js";
export async function registerLandmarkRoutes(app: FastifyInstance) {
  const morphWorker = new MorphWorker();
  app.addHook("onClose", async () => morphWorker.close());
  app.addHook("onRequest", requireBrowser);
  app.addHook("onRequest", requireModule("atlas"));
  app.addContentTypeParser(/^multipart\/form-data/, streamParser);
  const params = {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string", pattern: "^[A-Za-z0-9_-]+$" },
      view: { type: "string", enum: ["front", "profile"] },
    },
  };
  app.post<{ Params: { id: string }; Body: MorphRequest }>(
    "/landmark-api/projects/:id/morph",
    { schema: { params, body: morphBodySchema }, bodyLimit: 64 * 1024 },
    async (req) => renderMorph(morphWorker, req.params.id, req.principal!.id, req.body),
  );
  app.get<ApiRoute>("/landmark-api/projects", async (req, reply) =>
    listLandmarkProjects(reply, req.principal!.id),
  );
  app.post<ApiRoute>("/landmark-api/projects", async (req, reply) =>
    createLandmarkProject(req, reply, req.principal!),
  );
  app.get<ApiRoute>(
    "/landmark-api/projects/:id",
    { schema: { params } },
    async (req, reply) =>
      getLandmarkProject(reply, req.params.id, req.principal!.id),
  );
  app.patch<ApiRoute>(
    "/landmark-api/projects/:id",
    {
      schema: {
        params,
        body: { ...mutationBodySchema, required: ["revision"] },
      },
      bodyLimit: 2 * 1024 * 1024,
    },
    async (req, reply) =>
      updateLandmarkProject(req, reply, req.params.id, req.principal!.id),
  );
  app.delete<ApiRoute>(
    "/landmark-api/projects/:id",
    { schema: { params } },
    async (req, reply) =>
      deleteLandmarkProject(reply, req.params.id, req.principal!.id),
  );
  app.post<ApiRoute>(
    "/landmark-api/projects/:id/duplicate",
    { schema: { params } },
    async (req, reply) =>
      duplicateLandmarkProject(reply, req.params.id, req.principal!),
  );
  app.route<ApiRoute>({
    method: ["GET", "HEAD"],
    url: "/landmark-api/projects/:id/image/:view",
    schema: { params },
    handler: async (req, reply) =>
      serveLandmarkImage(
        req,
        reply,
        req.params.id,
        req.params.view,
        req.principal!.id,
      ),
  });
  app.post<ApiRoute>(
    "/landmark-api/projects/:id/views/:view",
    { schema: { params } },
    async (req, reply) =>
      addLandmarkProjectView(
        req,
        reply,
        req.params.id,
        req.params.view,
        req.principal!.id,
      ),
  );
  app.put<ApiRoute>(
    "/landmark-api/projects/:id/views/:view",
    { schema: { params } },
    async (req, reply) =>
      replaceLandmarkProjectView(
        req,
        reply,
        req.params.id,
        req.params.view,
        req.principal!.id,
      ),
  );
}
