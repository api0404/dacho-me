import { localOrigin, publicHostname, shortPrefix } from "./shared/origins.js";
import { releaseMaintenance } from "./shared/release-maintenance.js";
import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { checkDatabaseReadiness } from "./shared/database-readiness.js";
import { registerFileDeliveryHost } from "./hosts/file-delivery.js";
import { registerIntegrationHost } from "./hosts/integrations.js";
import { registerMainHost } from "./hosts/main.js";
import { registerShortLinkHost } from "./hosts/short-links.js";
import { fitnessSharingConflict, HttpError } from "./shared/errors.js";
import { registerNotionWebhooks } from "./domains/notion/webhooks.js";
import { wakeNotionScheduler } from "./domains/notion/routes.js";
export async function buildApp() {
  const release = await readFile(
    new URL("../release-id", import.meta.url),
    "utf8",
  ).then(
    (value) => {
      if (!/^[a-f0-9]{40}\n$/.test(value))
        throw new Error("Invalid packaged release ID.");
      return value.trim();
    },
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    },
  );
  const app = Fastify({ bodyLimit: 16 * 1024, requestTimeout: 0 });
  app.decorateRequest("current", null);
  app.decorateRequest("principal", null);
  app.addHook("onRequest", async (request, reply) => {
    if (
      releaseMaintenance() &&
      !(request.method === "GET" && request.url === "/health")
    )
      return reply
        .code(503)
        .header("Retry-After", "30")
        .header("Cache-Control", "no-store")
        .send({ error: "Release maintenance in progress." });
  });
  app.addHook("onSend", async (request, reply, payload) => {
    // Only the explicit public HTML routes can opt into indexing.
    const publicHtml =
      !localOrigin &&
      request.hostname === publicHostname &&
      /^\/public-(?:profile|page)-shell(?:\/|$)/.test(
        request.routeOptions.url ?? "",
      );
    if (!publicHtml || !reply.getHeader("X-Robots-Tag"))
      reply.header("X-Robots-Tag", "noindex, nofollow");
    // A rejected streaming upload may still have unread bytes. Do not let the
    // client reuse that connection for its next request.
    if (!request.raw.complete) reply.header("Connection", "close");
    return payload;
  });
  app.setErrorHandler((cause, _request, reply) => {
    const error = fitnessSharingConflict(cause);
    const status =
      error instanceof HttpError
        ? error.status
        : (error as { statusCode?: number }).statusCode || 500;
    if (status >= 500 && !(error instanceof HttpError)) console.error(error);
    return reply
      .code(status)
      .header("Cache-Control", "no-store")
      .send({
        error:
          error instanceof HttpError
            ? error.message
            : status === 400
              ? "Invalid request."
              : status === 413
                ? "Request is too large."
                : status < 500
                  ? (error as Error).message
                  : "Request failed.",
        ...(error instanceof HttpError && error.current
          ? { current: error.current }
          : {}),
      });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: "Not found" }),
  );
  app.get("/health", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const maintenance = releaseMaintenance();
      await checkDatabaseReadiness(maintenance);
      return {
        ok: true,
        ...(maintenance ? { maintenance } : {}),
        ...(release ? { release } : {}),
      };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });
  await app.register(registerMainHost);
  await app.register(registerIntegrationHost);
  await app.register(async (scope) =>
    registerNotionWebhooks(scope, wakeNotionScheduler),
  );
  await app.register(registerFileDeliveryHost);
  await app.register(registerShortLinkHost, { prefix: shortPrefix });
  return app;
}
