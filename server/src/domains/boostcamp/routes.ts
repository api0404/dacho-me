import type { FastifyInstance, FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { seal } from "../../shared/credential-seal.js";
import { postgresConnection } from "../../shared/postgres.js";
import { requireAnyModule } from "../identity/authorization.js";
import { worker } from "../../integrations/providers/boostcamp.js";
import { minimumIntervalMinutes, status, startBoostcampRun } from "../../integrations/jobs/boostcamp.js";
export { boostcampStatus, boostcampRun, startBoostcampRun, startBoostcampScheduler } from "../../integrations/jobs/boostcamp.js";

function requireOrigin(request: FastifyRequest) {
  if (
    !["https://dacho.me", "https://app.dacho.me"].includes(
      request.headers.origin ?? "",
    )
  )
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
    keyGenerator: (request) => request.principal?.id || request.ip,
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
      const user = request.principal!.id;
      await postgresConnection().query(
        `
      INSERT INTO integrations.connections AS previous (user_id,provider,configuration,interval_minutes) VALUES ($1,'boostcamp',jsonb_build_object('cutoff',CURRENT_DATE::text),$2)
      ON CONFLICT (user_id,provider) DO UPDATE SET interval_minutes=excluded.interval_minutes,
        next_run=CASE WHEN previous.credential_secret IS NOT NULL THEN CURRENT_TIMESTAMP+make_interval(mins=>excluded.interval_minutes) END
    `,
        [user, value.data],
      );
      return status(user);
    },
  );
  app.put("/boostcamp/connection", rate, async (request) => {
    const value = credential.safeParse(request.body);
    if (!value.success)
      throw new HttpError(400, "Enter your Boostcamp email and password.");
    const user = request.principal!.id;
    const outcome = await worker(
      { operation: "connect", ...value.data },
      35_000,
    );
    if (!outcome.ok || !outcome.refreshToken)
      throw new HttpError(
        422,
        "Boostcamp sign-in failed. Check your email and password.",
      );
    const result = await postgresConnection().query(
      `
      INSERT INTO integrations.connections AS previous (user_id,provider,configuration,interval_minutes,credential_secret,next_run,state) VALUES ($1,'boostcamp',jsonb_build_object('cutoff',CURRENT_DATE::text),20,$2,CURRENT_TIMESTAMP,'connected')
      ON CONFLICT (user_id,provider) DO UPDATE SET credential_secret=excluded.credential_secret,next_run=excluded.next_run,last_error=NULL,state='connected'
      WHERE previous.lease_until IS NULL OR previous.lease_until<=CURRENT_TIMESTAMP
    `,
      [user, seal(user, "boostcamp", outcome.refreshToken)],
    );
    if (!result.rowCount)
      throw new HttpError(409, "A sync is running. Try again shortly.");
    return status(user);
  });
  app.delete("/boostcamp/connection", rate, async (request) => {
    const user = request.principal!.id;
    const result = await postgresConnection().query(
      `
      UPDATE integrations.connections SET credential_secret=NULL,next_run=NULL,last_error=NULL,state='disconnected'
      WHERE user_id=$1 AND provider='boostcamp' AND (lease_until IS NULL OR lease_until<=CURRENT_TIMESTAMP)
    `,
      [user],
    );
    const current = await status(user);
    if (!result.rowCount && current.running)
      throw new HttpError(409, "A sync is running. Try again shortly.");
    return current;
  });
  app.post("/boostcamp/sync", rate, async (request, reply) => {
    await startBoostcampRun(request.principal!.id, false);
    return reply.code(202).send(await status(request.principal!.id));
  });
}
