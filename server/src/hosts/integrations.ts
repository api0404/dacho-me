import { clientAddress } from "../shared/client-address.js";
import rateLimit from "@fastify/rate-limit";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { FastifyInstance } from "fastify";
import {
  authenticateMcp,
  issuer,
  registerOAuth,
} from "../domains/integrations/oauth.js";
import { guideInstructions } from "../domains/assistant-guide/mcp.js";
import {
  connectionAllows,
  createMcpServer,
} from "../domains/integrations/tools.js";
import { HttpError } from "../shared/errors.js";
import { hostConstraint } from "../shared/origins.js";

// Isolated from browser APIs: bearer authentication does not weaken their
// session/origin checks and browser cookies never authorize MCP calls.
export async function registerIntegrationHost(app: FastifyInstance) {
  app.addHook("onRoute", (route) => {
    route.constraints = {
      ...route.constraints,
      host: hostConstraint(issuer),
    };
  });
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Pragma", "no-cache");
    if (request.headers.origin && request.headers.origin !== issuer)
      throw new HttpError(403, "Invalid request origin.");
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
    keyGenerator: clientAddress,
  });
  await app.register(registerOAuth);
  app.route({
    method: ["POST", "GET", "DELETE"],
    url: "/mcp",
    bodyLimit: 64 * 1024,
    handler: async (request, reply) => {
      const authorization = await authenticateMcp(request, reply);
      if (!authorization) return;
      // Stateless JSON responses: no persistent session or SSE stream required.
      if (request.method !== "POST")
        return reply
          .header("Allow", "POST")
          .code(405)
          .send({ error: "Method not allowed." });
      // Only the first request of a connection carries server instructions.
      const connecting = [request.body]
        .flat()
        .some(
          (message) =>
            (message as { method?: unknown } | null)?.method === "initialize",
        );
      const server = createMcpServer(
        authorization,
        connecting
          ? await guideInstructions(
              authorization.principal.id,
              connectionAllows(authorization),
            )
          : null,
      );
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      reply.hijack();
      reply.raw.setHeader("Cache-Control", "no-store");
      reply.raw.setHeader("Pragma", "no-cache");
      try {
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } finally {
        await server.close();
      }
    },
  });
}
