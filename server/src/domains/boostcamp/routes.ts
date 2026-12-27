import { accountOrAddress } from "../../shared/client-address.js";
import { browserOrigins } from "../../shared/origins.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import {
  minimumIntervalMinutes,
  status,
  startBoostcampRun,
  configureBoostcampSchedule,
  connectBoostcamp,
  disconnectBoostcamp,
} from "../../integrations/jobs/boostcamp.js";
export {
  boostcampStatus,
  boostcampRun,
  startBoostcampRun,
  startBoostcampScheduler,
} from "../../integrations/jobs/boostcamp.js";

function requireOrigin(request: FastifyRequest) {
  if (!browserOrigins.includes(request.headers.origin ?? ""))
    throw new HttpError(403, "Invalid request origin.");
}
const interval = z.number().int().min(minimumIntervalMinutes).max(525_600);
const credential = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(1024),
});

export async function registerBoostcampRoutes(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireAnyModule("boostcamp")(request);
    if (request.method !== "GET") requireOrigin(request);
  });
  const rate = { config: { rateLimit: { max: 8, timeWindow: "1 minute" } } };
  app.get("/boostcamp/status", (request) => status(request.principal!.id));
  app.put<{ Body: { intervalMinutes?: unknown } }>(
    "/boostcamp/schedule",
    rate,
    async (request) => {
      const value = interval.safeParse(request.body?.intervalMinutes);
      if (!value.success)
        throw new HttpError(
          400,
          `Enter a whole number of minutes, at least ${minimumIntervalMinutes}.`,
        );
      return configureBoostcampSchedule(request.principal!.id, value.data);
    },
  );
  app.put("/boostcamp/connection", rate, async (request) => {
    const value = credential.safeParse(request.body);
    if (!value.success)
      throw new HttpError(400, "Enter your Boostcamp email and password.");
    return connectBoostcamp(request.principal!.id, value.data);
  });
  app.delete("/boostcamp/connection", rate, async (request) => {
    return disconnectBoostcamp(request.principal!.id);
  });
  app.post("/boostcamp/sync", rate, async (request, reply) => {
    await startBoostcampRun(request.principal!.id, false);
    return reply.code(202).send(await status(request.principal!.id));
  });
}
