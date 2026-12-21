import type { FastifyInstance } from "fastify";
import { effectiveWeightSettings } from "../goals/service.js";
import { requireAnyModule } from "../identity/authorization.js";
import {
  renphoStatus,
  connectRenpho,
  disconnectRenpho,
  queueRenpho,
} from "../../integrations/jobs/renpho.js";
import { HttpError } from "../../shared/errors.js";
import {
  createWeight,
  deleteWeight,
  readWeights,
  registerBodyRoutes,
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
  app.get("/weight/renpho", (request) => renphoStatus(request.principal!.id));
  app.put("/weight/renpho/connection", (request) =>
    connectRenpho(request.principal!.id, request.body),
  );
  app.delete("/weight/renpho/connection", (request) =>
    disconnectRenpho(request.principal!.id),
  );
  app.post("/weight/renpho/sync", (request) =>
    queueRenpho(request.principal!.id),
  );

  app.get("/weight/settings", (request) =>
    effectiveWeightSettings(request.principal!.id),
  );
  // Preserve a useful error for older clients without allowing a second target source.
  app.put("/weight/target", async () => {
    throw new HttpError(
      409,
      "Create or edit your body weight target in Goals.",
    );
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
