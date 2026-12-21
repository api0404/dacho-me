import type { FastifyInstance } from "fastify";
import { shortNotFoundPage } from "../domains/library/links.js";
import { postgresConnection } from "../shared/postgres.js";
import type { ApiRoute } from "../shared/types.js";
import { appOrigin, hostConstraint, shortOrigin } from "../shared/origins.js";
export async function registerShortLinkHost(app: FastifyInstance) {
  app.addHook("onRoute", (route) => {
    route.constraints = {
      ...route.constraints,
      host: hostConstraint(shortOrigin),
    };
  });
  app.addHook("onRequest", async (_req, reply) => {
    reply.headers({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/", async (_req, reply) =>
    reply.redirect(appOrigin + "/files#links", 302),
  );
  app.get<ApiRoute>("/:slug", async (request, reply) => {
    const slug = request.params.slug;
    const sql =
      request.method === "GET"
        ? "UPDATE library.short_links SET access_count=access_count+1,last_accessed_at=CURRENT_TIMESTAMP" +
          " WHERE slug=$1 AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP) RETURNING target"
        : "SELECT target FROM library.short_links WHERE slug=$1 AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)";
    const link = /^[A-Za-z0-9_-]{3,64}$/.test(slug)
      ? (await postgresConnection().query<{ target: string }>(sql, [slug]))
          .rows[0]
      : undefined;
    if (!link)
      return reply
        .code(404)
        .type("text/html; charset=utf-8")
        .send(shortNotFoundPage);
    return reply.redirect(link.target, 302);
  });
}
