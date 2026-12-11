import type { FastifyInstance } from "fastify";
import { requireAnyModule } from "../identity/authorization.js";
import { trainingAnalytics } from "./service.js";

export async function registerTrainingRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireAnyModule("boostcamp")(request);
  });
  app.get("/training/analytics", (request) =>
    trainingAnalytics(request.principal!.id),
  );
}
