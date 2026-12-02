import type { FastifyInstance } from "fastify";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import { uuid } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import { trainingSettings, saveTrainingPlan, validateTrainingPlan, trainingAnalytics } from "./service.js";
export { trainingSettings, saveTrainingPlan, validateTrainingPlan, trainingAnalytics } from "./service.js";

export async function registerTrainingRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireAnyModule("boostcamp")(request);
  });
  app.get("/training/settings", async request => trainingSettings(request.principal!.id));
  app.put<{ Body: { source?: unknown } }>("/training/settings", async request => {
    const id = request.principal!.id;
    const source = request.body?.source === null ? null : uuid(request.body?.source);
    if (source) {
      const notion = notionFor(id);
      if (!notion) throw new HttpError(409, "Connect your Notion integration in Account first.");
      await validateTrainingPlan(notion, source);
    }
    saveTrainingPlan(id, source);
    return trainingSettings(id);
  });
  app.get("/training/analytics", async request => trainingAnalytics(request.principal!.id));
}
