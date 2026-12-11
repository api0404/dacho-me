import type { FastifyInstance } from "fastify";
import { effectiveWeightSettings } from "../goals/service.js";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import {
  createWeight,
  deleteWeight,
  readWeights,
  registerBodyRoutes,
  saveWeightTarget,
  updateWeight,
} from "./body.js";

export { dateValue } from "./date.js";

export async function registerWeightRoutes(app: FastifyInstance) {
  const requireWeight = requireAnyModule("weight");
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireWeight(request);
  });
  registerBodyRoutes(app);

  app.get("/weight/settings", (request) =>
    effectiveWeightSettings(request.principal!.id),
  );
  app.put<{ Body: { target?: unknown } }>("/weight/target", async (request) => {
    const user = request.principal!.id;
    if ((await effectiveWeightSettings(user)).goalsManaged)
      throw new HttpError(409, "Edit your body weight target in Goals.");
    await saveWeightTarget(user, request.body?.target);
    return { target: request.body.target };
  });
  app.get("/weight/measurements", (request) =>
    readWeights(request.principal!.id),
  );
  app.post("/weight/measurements", (request) =>
    createWeight(request.principal!.id, request.body),
  );
  app.patch<{ Params: { id: string } }>("/weight/measurements/:id", (request) =>
    updateWeight(request.principal!.id, request.params.id, request.body),
  );
  app.delete<{ Params: { id: string }; Querystring: { revision?: string } }>(
    "/weight/measurements/:id",
    async (request, reply) => {
      await deleteWeight(
        request.principal!.id,
        request.params.id,
        request.query.revision,
      );
      return reply.code(204).send();
    },
  );
}
