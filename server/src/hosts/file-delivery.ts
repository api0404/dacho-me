import type { FastifyInstance } from "fastify";
import { sessionFor } from "../domains/identity/auth.js";
import { registerLiftShareDelivery } from "../domains/fitness-media/lift-share-delivery.js";
import { registerDeliveryRoutes } from "../domains/library/delivery-routes.js";
import { HttpError } from "../shared/errors.js";
import { fileOrigin, hostConstraint } from "../shared/origins.js";
export async function registerFileDeliveryHost(app: FastifyInstance) {
  app.addHook("onRoute", (route) => {
    route.constraints = {
      ...route.constraints,
      host: hostConstraint(fileOrigin),
    };
  });
  app.addHook("onRequest", async (request) => {
    if (
      !["GET", "HEAD"].includes(request.method) &&
      request.headers.origin !== fileOrigin
    )
      throw new HttpError(403, "Invalid request origin.");
    request.current = await sessionFor(request);
  });
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 4096 },
    (_req, body, done) => done(null, body),
  );
  await app.register(registerDeliveryRoutes);
  await app.register(registerLiftShareDelivery);
}
