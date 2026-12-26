import type { FastifyInstance } from "fastify";
import { requireAdmin } from "../../domains/identity/authorization.js";
import {
  connectSchool,
  disconnectSchool,
  replaceFeed,
  savePreferences,
  schoolFeed,
  schoolStatus,
  sourceId,
  syncSchool,
} from "./service.js";

type Source = { Params: { source: string } };
export async function registerSchoolRoutes(app: FastifyInstance) {
  // Calendar services cannot sign in. The random token is the only credential.
  app.get<{ Params: { token: string } }>(
    "/school/calendar/:token.ics",
    async (request, reply) =>
      reply
        .type("text/calendar; charset=utf-8")
        .send(await schoolFeed(request.params.token)),
  );
  app.get<{ Params: { token: string } }>(
    "/school/calendar/:token/exams.ics",
    async (request, reply) =>
      reply
        .type("text/calendar; charset=utf-8")
        .send(await schoolFeed(request.params.token, true)),
  );
  await app.register(async (scope) => {
    scope.addHook("onRequest", requireAdmin);
    scope.get("/school", (request) => schoolStatus(request.principal!.id));
    scope.post("/school/calendar", (request) =>
      replaceFeed(request.principal!.id),
    );
    scope.put("/school/preferences", (request) =>
      savePreferences(request.principal!.id, request.body),
    );
    scope.put<Source>("/school/sources/:source", (request) =>
      connectSchool(
        request.principal!.id,
        sourceId(request.params.source),
        request.body,
      ),
    );
    scope.post<Source>("/school/sources/:source/sync", async (request) => {
      await syncSchool(request.principal!.id, sourceId(request.params.source));
      return schoolStatus(request.principal!.id);
    });
    scope.delete<Source>("/school/sources/:source", (request) =>
      disconnectSchool(request.principal!.id, sourceId(request.params.source)),
    );
  });
}
